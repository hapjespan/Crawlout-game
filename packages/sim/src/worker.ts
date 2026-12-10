import { HASH_INTERVAL_FRAMES } from '@crawlout/protocol';
import type { FogMask, FrameBundle, PlayerStatus } from '@crawlout/protocol';
import type { SimEnv, SimInit } from './config.js';
import type { Sim, SimWinner } from './sim.js';
import { imod } from './math/int.js';
import { createSim, deserialize } from './sim.js';
import { PlayerView } from './view.js';

// Worker-schil zonder klok: berichten in, tick() als de bundel er is, snapshot uit als transferable.
// De timer die step() aanroept staat buiten de sim (packages/sim/host/worker-entry.ts) en valt buiten de
// determinisme-lint. Deze module raakt geen globals aan; de host geeft een port mee.
// Commando's in een bundel worden in Sim.applyBundle met zod gevalideerd, dus buiten de tick.
//
// Inhalen (resync, hapering): staan er meer dan CATCH_UP_BACKLOG bundels klaar, of is er net een state geladen, dan
// tikt pump() door zolang de host tijd geeft (een tijdbudget per timer-slag, de klok zit in de host) en post hij alleen
// de snapshot van de laatste tick; de state-hashes van de tussenliggende meldframes (frame % HASH_INTERVAL_FRAMES == 0)
// gaan als één `hashes`-bericht mee, zodat de client ze aan de relay kan melden. Events van overgeslagen snapshots
// vervallen (alleen VFX, audio en meldingen). Anders tikt hij hoogstens maxTicks keer met een snapshot per tick.
//
// Fog of war (protocol 0.11.0; bevestigd in fase-0 sectie 23 besluit 1): with `viewer` in init or load (the local player) every snapshot is the one of
// that player (view.ts: own entities, map features, what he sees now, ghosts of enemy buildings); the hash in the header
// stays the hash of the whole shared state. Without `viewer` (replay tools, a spectator) the snapshot holds everything.
// `fog` asks the fog mask of a player (the HUD and render overlay), like `query` asks his status.

export type SimWorkerInbound =
  /** Nieuwe sim met startopstelling (map-features, hoofdgebouwen, startunits) uit init. */
  | { readonly kind: 'init'; readonly init: SimInit; readonly viewer?: number }
  /** Geserialiseerde state laden (resync, desync-dump terugzetten). */
  | {
      readonly kind: 'load';
      readonly state: ArrayBuffer;
      readonly env: SimEnv;
      readonly viewer?: number;
    }
  | { readonly kind: 'bundle'; readonly bundle: FrameBundle }
  | { readonly kind: 'dump' }
  /** queryMessage (contract 1): spelerstatus voor de HUD, op verzoek. */
  | { readonly kind: 'query'; readonly playerId: number }
  /** Fog of war (protocol 0.11.0): the fog mask of a player, on request. */
  | { readonly kind: 'fog'; readonly playerId: number }
  /**
   * Fog of war: switch the snapshot filter (null = everything, a spectator or a dev reveal; a playerId = his view,
   * ghosts seeded from World.spotted). Presentation only; the sim and the hash do not change.
   */
  | { readonly kind: 'viewer'; readonly viewer: number | null };

export type SimWorkerOutbound =
  | { readonly kind: 'ready'; readonly frame: number; readonly hash: number }
  | { readonly kind: 'snapshot'; readonly buffer: ArrayBuffer }
  /**
   * Tijdens het inhalen: de state-hash na elk meldframe (frame % HASH_INTERVAL_FRAMES == 0) waarvan geen snapshot
   * gepost is, oplopend. Komt vóór de snapshot van de laatste tick van dezelfde slag.
   */
  | {
      readonly kind: 'hashes';
      readonly reports: readonly { readonly frame: number; readonly hash: number }[];
    }
  | {
      readonly kind: 'state';
      readonly frame: number;
      readonly hash: number;
      readonly buffer: ArrayBuffer;
    }
  /** Antwoord op query: status na het laatst uitgevoerde frame (frame = aantal uitgevoerde ticks). */
  | {
      readonly kind: 'status';
      readonly frame: number;
      readonly status: PlayerStatus;
      readonly winner: SimWinner | null;
    }
  /** Answer to fog: the fog mask after the last executed frame (its buffers are transferred). */
  | { readonly kind: 'fog'; readonly mask: FogMask }
  /** `request`: the inbound kind that failed, so a caller waiting on a reply (dump) can drop its wait. */
  | {
      readonly kind: 'error';
      readonly message: string;
      readonly request?: SimWorkerInbound['kind'];
    };

export interface SimWorkerPort {
  post(msg: SimWorkerOutbound, transfer: ArrayBuffer[]): void;
}

export interface SimWorkerCore {
  receive(msg: SimWorkerInbound): void;
  /** Draait maximaal maxTicks ticks zolang de bundel voor het volgende frame er is. Geeft het aantal ticks. */
  step(maxTicks?: number): number;
  /** Of de volgende slag een inhaalslag is: meer dan CATCH_UP_BACKLOG bundels klaar, of net een state geladen. */
  catchingUp(): boolean;
  /**
   * Eén timer-slag. Inhalen: tikken zolang er bundels zijn en keepGoing() true geeft (minstens één tick), met alleen
   * de laatste snapshot plus een hashes-bericht. Anders step(maxTicks). Geeft het aantal ticks.
   */
  pump(maxTicks: number, keepGoing: () => boolean): number;
  readonly sim: Sim | null;
}

/** Meer klaarliggende bundels dan dit is een achterstand: de worker gaat inhalen. */
export const CATCH_UP_BACKLOG = 16;

export function createSimWorkerCore(port: SimWorkerPort): SimWorkerCore {
  let sim: Sim | null = null;
  /** The snapshot filter of the local player (fog of war), or null: snapshots with everything. */
  let view: PlayerView | null = null;
  /** Net een state geladen: de eerstvolgende slagen halen in tot er geen bundels meer klaarliggen. */
  let loaded = false;
  const snapshot = (s: Sim): ArrayBuffer => (view === null ? s.writeSnapshot() : view.write(s));

  const fail = (e: unknown, request?: SimWorkerInbound['kind']): void => {
    const message = e instanceof Error ? e.message : String(e);
    port.post({ kind: 'error', message, ...(request ? { request } : {}) }, []);
  };

  const ready = (s: Sim): void => {
    port.post({ kind: 'ready', frame: s.frame, hash: s.hash() }, []);
  };

  const catchingUp = (): boolean =>
    sim !== null && (loaded || sim.readyBundles() > CATCH_UP_BACKLOG);

  const core: SimWorkerCore = {
    get sim() {
      return sim;
    },
    receive(msg) {
      try {
        switch (msg.kind) {
          case 'init':
            sim = createSim(msg.init);
            view = msg.viewer === undefined ? null : new PlayerView(msg.viewer);
            view?.observe(sim);
            loaded = false;
            ready(sim);
            return;
          case 'load':
            sim = deserialize(msg.state, msg.env);
            view = msg.viewer === undefined ? null : new PlayerView(msg.viewer);
            view?.seed(sim);
            loaded = true;
            ready(sim);
            return;
          case 'bundle':
            if (sim === null) throw new Error('bundel ontvangen voor init');
            sim.applyBundle(msg.bundle);
            return;
          case 'dump': {
            if (sim === null) throw new Error('dump gevraagd voor init');
            const buffer = sim.serialize();
            port.post({ kind: 'state', frame: sim.frame, hash: sim.hash(), buffer }, [buffer]);
            return;
          }
          case 'query':
            if (sim === null) throw new Error('query voor init');
            port.post(
              {
                kind: 'status',
                frame: sim.frame,
                status: sim.playerStatus(msg.playerId),
                winner: sim.winner(),
              },
              [],
            );
            return;
          case 'viewer':
            if (sim === null) throw new Error('viewer voor init');
            view = msg.viewer === null ? null : new PlayerView(msg.viewer);
            view?.seed(sim);
            return;
          case 'fog': {
            if (sim === null) throw new Error('fog voor init');
            const mask = sim.fogMask(msg.playerId);
            port.post({ kind: 'fog', mask }, [
              mask.explored.buffer as ArrayBuffer,
              mask.visible.buffer as ArrayBuffer,
            ]);
            return;
          }
        }
      } catch (e) {
        fail(e, msg.kind);
      }
    },
    step(maxTicks = 1) {
      if (sim === null) return 0;
      let n = 0;
      try {
        while (n < maxTicks && sim.hasBundle()) {
          sim.tick();
          n++;
          const buffer = snapshot(sim);
          port.post({ kind: 'snapshot', buffer }, [buffer]);
        }
      } catch (e) {
        fail(e);
      }
      return n;
    },
    catchingUp,
    pump(maxTicks, keepGoing) {
      if (sim === null) return 0;
      if (!catchingUp()) return core.step(maxTicks);
      let n = 0;
      const reports: { frame: number; hash: number }[] = [];
      try {
        while (sim.hasBundle()) {
          const hash = sim.tick();
          n++;
          view?.observe(sim);
          const frame = sim.frame - 1;
          if (imod(frame, HASH_INTERVAL_FRAMES) === 0) reports.push({ frame, hash });
          if (!keepGoing()) break;
        }
        if (!sim.hasBundle()) loaded = false;
        if (n === 0) return 0;
        // de laatste tick meldt zijn hash via de snapshot-header, zoals buiten het inhalen
        if (reports.length > 0 && reports[reports.length - 1]!.frame === sim.frame - 1)
          reports.pop();
        if (reports.length > 0) port.post({ kind: 'hashes', reports }, []);
        const buffer = snapshot(sim);
        port.post({ kind: 'snapshot', buffer }, [buffer]);
      } catch (e) {
        fail(e);
      }
      return n;
    },
  };
  return core;
}

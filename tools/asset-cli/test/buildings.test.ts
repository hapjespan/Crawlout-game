// Building variants (assets/src/buildings/variants.json): config, budgets and the generated buildings.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getBounds } from '@gltf-transform/functions';
import { beforeAll, describe, expect, it } from 'vitest';
import { BUDGETS } from '../src/budgets.js';
import {
  buildBuildings,
  buildingLodTargets,
  validateBuildingDocument,
  type BuildingsResult,
} from '../src/buildings.js';
import { createIO } from '../src/lods.js';
import { manifestSchema } from '../src/manifest.js';
import { parseVariants } from '../src/variants.js';
import { readSplitJson } from '../src/splitJson.js';
import {
  srcDir,
  variantsPath,
  buildingsJson,
  config,
  ids,
  deepCopy,
  buildAllVariants,
} from './buildings.helpers.js';

let built: BuildingsResult;
beforeAll(async () => {
  built = await buildAllVariants();
}, 240_000);

describe('variants.json', () => {
  it('valideert en dekt alle Dweller-gebouwen uit data/buildings.json (acht hier, de robotgebouwen in robots.json)', () => {
    const dwellers = buildingsJson.filter((b) => b.visuals.mesh.startsWith('dweller_building_'));
    // data 0.15.0: tien gebouwen; robotfabriek en laserturret komen uit assets/src/robots.json (src/robots.ts)
    const robots = readSplitJson(join(srcDir, 'robots.json')) as {
      buildings: Record<string, { footprint: { w: number; h: number } }>;
    };
    expect(dwellers).toHaveLength(10);
    const inVariants = dwellers.filter((b) => robots.buildings[b.visuals.mesh] === undefined);
    expect(inVariants).toHaveLength(8);
    expect(ids).toEqual(inVariants.map((b) => b.visuals.mesh).sort());
    for (const b of dwellers) {
      const footprint =
        config.variants[b.visuals.mesh]?.footprint ?? robots.buildings[b.visuals.mesh]?.footprint;
      expect(footprint, b.visuals.mesh).toEqual(b.footprint);
    }
  });

  it('verwijst alleen naar bestaande bronnen, bronmaterialen en effen materialen', () => {
    // parseVariants controleert de verwijzingen; een kapotte verwijzing gooit een fout met het pad.
    expect(() => parseVariants(JSON.parse(readFileSync(variantsPath, 'utf8')))).not.toThrow();
  });

  it('weigert een onbekende bron, een onbekend materiaal en een ontbrekend team-materiaal', () => {
    const base = deepCopy(config);
    const first = Object.keys(base.variants)[0]!;
    const bad = deepCopy(base);
    const house = bad.variants[first]!.parts.find((p) => p.type === 'house')!;
    if (house.type === 'house') house.source = 'bestaat_niet';
    expect(() => parseVariants(bad)).toThrow(/onbekende bron "bestaat_niet"/);

    const noTeam = deepCopy(base);
    noTeam.variants[first]!.parts = noTeam.variants[first]!.parts.filter(
      (p) => !('material' in p && /team/i.test(p.material)),
    );
    expect(() => parseVariants(noTeam)).toThrow(/geen team-materiaal/);

    const tint = deepCopy(base);
    tint.variants[first]!.tints = { onbekend: '#ffffff' };
    expect(() => parseVariants(tint)).toThrow(/onbekend uitvoermateriaal "onbekend"/);

    const color = deepCopy(base);
    color.variants[first]!.tints = { roof: 'rood' };
    expect(() => parseVariants(color)).toThrow(/#rrggbb/);
  });
});

describe('budgetten voor kind building', () => {
  it('LOD0 tot LOD2 dalen en LOD0 van elke variant blijft binnen het plafond', () => {
    const [m0, m1, m2] = BUDGETS.buildingMaxTris;
    expect(m0).toBeGreaterThan(m1);
    expect(m1).toBeGreaterThan(m2);
    expect(m0).toBeLessThanOrEqual(2500);
    for (const [id, variant] of Object.entries(config.variants)) {
      expect(variant.lod0Triangles, id).toBeLessThanOrEqual(m0);
      const [t0, t1, t2] = buildingLodTargets(variant.lod0Triangles);
      expect(t0, id).toBeGreaterThanOrEqual(t1);
      expect(t1, id).toBeGreaterThanOrEqual(t2);
      expect(t1, id).toBeLessThanOrEqual(m1);
      expect(t2, id).toBeLessThanOrEqual(m2);
    }
  });

  it('de gebouwen in de uitvoer houden de budgetten per LOD en het hoofdgebouw zit rond 1500 tot 2500', () => {
    for (const entry of built.entries) {
      entry.lods.forEach((lod, level) => {
        expect(lod.triangles, `${entry.id} LOD${level}`).toBeGreaterThan(0);
        expect(lod.triangles, `${entry.id} LOD${level}`).toBeLessThanOrEqual(
          BUDGETS.buildingMaxTris[level]!,
        );
      });
      expect(entry.lods[0].triangles, entry.id).toBeGreaterThanOrEqual(entry.lods[1].triangles);
      expect(entry.lods[1].triangles, entry.id).toBeGreaterThanOrEqual(entry.lods[2].triangles);
    }
    const hq = built.entries.find((e) => e.id === 'dweller_building_hq')!;
    expect(hq.lods[0].triangles).toBeGreaterThanOrEqual(1500);
    expect(hq.lods[0].triangles).toBeLessThanOrEqual(2500);
  });
});

describe('gebouwen uit de generator', () => {
  it('bouwt alle acht zonder fouten', () => {
    expect(built.reports.map((r) => r.id).sort()).toEqual(ids);
    for (const report of built.reports) expect(report.errors, report.id).toEqual([]);
    expect(built.entries).toHaveLength(8);
  });

  it('staat binnen de footprint en vult hem grotendeels (geen grondplaat), midden bij de oorsprong, grond op y=0 (alle LODs)', async () => {
    const io = createIO();
    for (const id of ids) {
      const { w, h } = config.variants[id]!.footprint;
      for (const level of [0, 1, 2] as const) {
        const bytes = built.outputs.get(`${id}/lod${level}.glb`)!;
        const document = await io.readBinary(bytes);
        const { min, max } = getBounds(document.getRoot().listScenes()[0]!);
        const label = `${id} LOD${level}`;
        const fill = BUDGETS.buildingFootprintMinFill[level];
        const sx = max[0]! - min[0]!;
        const sz = max[2]! - min[2]!;
        expect(sx, `${label} breedte`).toBeLessThanOrEqual(w * 1.05);
        expect(sz, `${label} diepte`).toBeLessThanOrEqual(h * 1.05);
        expect(sx, `${label} breedte vulling`).toBeGreaterThanOrEqual(w * fill);
        expect(sz, `${label} diepte vulling`).toBeGreaterThanOrEqual(h * fill);
        expect(Math.abs((max[0]! + min[0]!) / 2), `${label} midden x`).toBeLessThanOrEqual(
          w * BUDGETS.buildingCentreTolerance,
        );
        expect(Math.abs((max[2]! + min[2]!) / 2), `${label} midden z`).toBeLessThanOrEqual(
          h * BUDGETS.buildingCentreTolerance,
        );
        expect(Math.abs(min[1]!), `${label} grond`).toBeLessThanOrEqual(0.01);
        expect(max[1]!, `${label} hoogte`).toBeGreaterThan(1);
      }
    }
  });

  it('geen grondplaat: geen onderdeel is een vlakke box die de footprint vult (die stak af tegen het terrein)', () => {
    for (const id of ids) {
      const { w, h } = config.variants[id]!.footprint;
      for (const part of config.variants[id]!.parts) {
        if (part.type !== 'box') continue;
        const [sx, sy, sz] = part.size;
        const flat = sy <= 0.1 && part.position[1] <= 0.01;
        expect(flat && sx >= w * 0.85 && sz >= h * 0.85, `${id}: grondplaat ${part.material}`).toBe(
          false,
        );
      }
    }
    expect(config.flatMaterials['dirt']).toBeUndefined();
  });

  it('manifest: kind building, bounds, drie LODs, footprint en team-materialen; schema accepteert het', () => {
    const manifest = manifestSchema.parse({ version: 1, assets: built.entries });
    for (const entry of manifest.assets) {
      expect(entry.kind).toBe('building');
      expect(entry.lods.map((l) => l.level)).toEqual([0, 1, 2]);
      expect(entry.footprint).toEqual(config.variants[entry.id]!.footprint);
      expect(entry.teamMaterials!.length).toBeGreaterThan(0);
      expect(entry.teamMaterials!.every((n) => /team/i.test(n))).toBe(true);
      expect(entry.boneCount).toBe(0);
      expect(entry.baked).toBeUndefined();
      const { w, h } = entry.footprint!;
      expect(entry.bounds.max[0] - entry.bounds.min[0]).toBeLessThanOrEqual(w * 1.05);
      expect(entry.bounds.max[0] - entry.bounds.min[0]).toBeGreaterThanOrEqual(w * 0.85);
      expect(entry.bounds.max[2] - entry.bounds.min[2]).toBeLessThanOrEqual(h * 1.05);
      expect(entry.bounds.max[2] - entry.bounds.min[2]).toBeGreaterThanOrEqual(h * 0.85);
      expect(entry.bounds.min[1]).toBeCloseTo(0, 2);
    }
  });

  it('elke LOD heeft een team-materiaal, geen PBR-extensies en geen andere textures dan diffuse', async () => {
    const io = createIO();
    for (const id of ids) {
      for (const level of [0, 1, 2] as const) {
        const document = await io.readBinary(built.outputs.get(`${id}/lod${level}.glb`)!);
        const root = document.getRoot();
        expect(
          root.listMaterials().some((m) => /team/i.test(m.getName())),
          `${id} LOD${level} team`,
        ).toBe(true);
        const used = root.listExtensionsUsed().map((e) => e.extensionName);
        expect(
          used.filter((n) => n.startsWith('KHR_materials_')),
          `${id} extensies`,
        ).toEqual([]);
        expect(validateBuildingDocument(document, level), `${id} LOD${level}`).toEqual([]);
        for (const texture of root.listTextures()) {
          const [tw, th] = texture.getSize()!;
          expect(Math.max(tw, th), `${id} textuurmaat`).toBeLessThanOrEqual(
            BUDGETS.buildingTextureSizes[level]!,
          );
        }
      }
    }
  });

  it('textures op 1024, 512 en 256 per LOD (de bron-textures van 1024 blijven op LOD0 op 1024)', async () => {
    expect(BUDGETS.buildingTextureSizes).toEqual([1024, 512, 256]);
    const io = createIO();
    const largest = async (level: number): Promise<number> => {
      const document = await io.readBinary(
        built.outputs.get(`dweller_building_housing/lod${level}.glb`)!,
      );
      return Math.max(
        ...document
          .getRoot()
          .listTextures()
          .map((t) => Math.max(...t.getSize()!)),
      );
    };
    expect(await largest(0)).toBe(1024);
    expect(await largest(1)).toBe(512);
    expect(await largest(2)).toBe(256);
  });

  it('is deterministisch: twee runs geven dezelfde bytes', async () => {
    const again = await buildBuildings(config, srcDir, 'buildings/variants.json');
    expect([...again.outputs.keys()].sort()).toEqual([...built.outputs.keys()].sort());
    for (const [path, bytes] of built.outputs)
      expect(Buffer.from(again.outputs.get(path)!).equals(Buffer.from(bytes)), path).toBe(true);
  }, 240_000);
});

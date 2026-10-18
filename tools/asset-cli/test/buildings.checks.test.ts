// Building tests, split from buildings.test.ts: the checks on generated building documents.
import { join } from 'node:path';
import { getBounds } from '@gltf-transform/functions';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  checkBuildingDocument,
  generateBuilding,
  loadSourceHouse,
  validateBuildingDocument,
  type BuildingsResult,
  type SourceHouse,
} from '../src/buildings.js';
import { createIO } from '../src/lods.js';
import { parseVariants, type HousePart, type VariantsConfig } from '../src/variants.js';
import { srcDir, config, deepCopy, buildAllVariants } from './buildings.helpers.js';

let built: BuildingsResult;
beforeAll(async () => {
  built = await buildAllVariants();
}, 240_000);

describe('controles op gebouw-documenten', () => {
  let source: SourceHouse;
  const house = config.sources['house']!;
  beforeAll(async () => {
    source = await loadSourceHouse(join(srcDir, house.file), {
      metersPerUnit: house.metersPerUnit,
      keep: house.keep,
    });
  });

  it('wijst een verkeerde footprint, een zwevend gebouw en een ontbrekend team-materiaal af', async () => {
    const id = 'dweller_building_housing';
    const variant = config.variants[id]!;
    // Het huis staat op wereldschaal (12,1 x 18,6 m); een footprint van 3 x 3 past er niet omheen.
    const generated = await generateBuilding(config, id, 0, new Map([['house', source]]));
    const errors = checkBuildingDocument(generated.document, { w: 3, h: 3 }, 0);
    expect(errors.join('\n')).toMatch(/breedte \(x\) is 12\.\d+ m, footprint 3 m/);
    expect(errors.join('\n')).toMatch(/diepte \(z\) is 18\.\d+ m, footprint 3 m/);
    expect(checkBuildingDocument(generated.document, variant.footprint, 0)).toEqual([]);

    const floating = deepCopy(config);
    for (const part of floating.variants[id]!.parts)
      part.position = [part.position[0], 0.5, part.position[2]];
    const lifted = await generateBuilding(floating, id, 0, new Map([['house', source]]));
    expect(checkBuildingDocument(lifted.document, variant.footprint, 0).join('\n')).toMatch(
      /de grond staat op y=0\.5/,
    );

    const plain = await generateBuilding(config, id, 0, new Map([['house', source]]));
    plain.document
      .getRoot()
      .listMaterials()
      .forEach((m) => m.setName(m.getName().replace(/team/i, 'banier')));
    expect(validateBuildingDocument(plain.document, 0).join('\n')).toMatch(/geen team-materiaal/);
  });

  /** Het eerste volledige huisonderdeel van `id` als enige onderdeel (om de bounds van het huis te meten). */
  const houseOnly = (id: string, patch: Partial<HousePart> = {}): VariantsConfig => {
    const copy = deepCopy(config);
    const part = copy.variants[id]!.parts.find((p) => p.type === 'house' && p.maxLod !== 0)!;
    copy.variants[id]!.parts = [{ ...part, ...patch, select: undefined } as HousePart];
    delete copy.variants[id]!.parts[0]!.maxLod;
    return copy;
  };
  const sizeOf = async (cfg: VariantsConfig, id: string, level: 0 | 1 | 2 = 0) => {
    const doc = (await generateBuilding(cfg, id, level, new Map([['house', source]]))).document;
    const { min, max } = getBounds(doc.getRoot().listScenes()[0]!);
    return [max[0]! - min[0]!, max[1]! - min[1]!, max[2]! - min[2]!] as const;
  };

  it('één wereldschaal: elk huis is het bronhuis maal metersPerUnit, ook gedraaid', async () => {
    // Het bronhuis (zonder de losse plank en het touw buiten `keep`) is 494,8 x 407,9 x 759,0 eenheden (x, y, z).
    const natural = [494.84, 407.88, 758.99] as const;
    const s = house.metersPerUnit;
    const id = 'dweller_building_housing';
    const [x, y, z] = await sizeOf(houseOnly(id, { position: [0, 0, 0] }), id);
    expect(x).toBeCloseTo(natural[0] * s, 1);
    expect(y).toBeCloseTo(natural[1] * s, 1);
    expect(z).toBeCloseTo(natural[2] * s, 1);
    const [rx, ry, rz] = await sizeOf(houseOnly(id, { rotation: [0, 90, 0] }), id);
    expect(rx).toBeCloseTo(natural[2] * s, 1);
    expect(ry).toBeCloseTo(natural[1] * s, 1);
    expect(rz).toBeCloseTo(natural[0] * s, 1);
  });

  it('geen eigen maat per variant: een huisonderdeel met size, fit of heightFactor wordt geweigerd', () => {
    for (const field of [{ size: [3, 3] }, { fit: 'contain' }, { heightFactor: 1 }]) {
      const bad = deepCopy(config) as unknown as {
        variants: Record<string, { parts: Record<string, unknown>[] }>;
      };
      const part = bad.variants['dweller_building_housing']!.parts.find((p) => p.type === 'house')!;
      Object.assign(part, field);
      expect(() => parseVariants(bad)).toThrow(/Unrecognized key/);
    }
  });

  it('de deur is minstens 2,1 m hoog, gemeten in de geometrie van de bron', () => {
    const door = house.door!;
    expect(door).toBeDefined();
    const height = (door.lintelY - door.floorY) * house.metersPerUnit;
    expect(height).toBeGreaterThanOrEqual(2.1);
    expect(height).toBeLessThan(2.4);
    // Het kozijn (frame_wood) rond `door.at`: de onderkant van de bovendorpel ligt op lintelY.
    const frame = source.meshes.find((m) => m.material === 'Material.007')!.mesh;
    const lintels = new Set<number>();
    for (let i = 0; i < frame.positions.length; i += 3) {
      const [x, y, z] = [frame.positions[i]!, frame.positions[i + 1]!, frame.positions[i + 2]!];
      if (Math.abs(x - door.at[0]) < 8 && Math.abs(z - door.at[1]) < 25 && y > door.floorY + 50)
        lintels.add(Math.round(y * 10) / 10);
    }
    expect([...lintels].some((y) => Math.abs(y - door.lintelY) < 0.5)).toBe(true);
    // De vloer: een groot horizontaal vlak van de muren (wall_paint) op floorY, en de deuropening loopt erboven door.
    const walls = source.meshes.find((m) => m.material === 'Material.001')!.mesh;
    let floorArea = 0;
    for (let t = 0; t < walls.indices.length; t += 3) {
      const ys = [0, 1, 2].map((k) => walls.positions[walls.indices[t + k]! * 3 + 1]!);
      if (ys.every((y) => Math.abs(y - door.floorY) < 0.5)) floorArea++;
    }
    expect(floorArea).toBeGreaterThan(10);
  });

  it('woning en hoofdgebouw: het huis met de deur zit erin en de nok is minstens 1,9 keer een poppetje van 1,8 m', async () => {
    const io = createIO();
    const door = house.door!;
    const top = source.meshes.flatMap((m) => [...m.mesh.positions].filter((_, i) => i % 3 === 1));
    const [minY, maxY] = [Math.min(...top), Math.max(...top)];
    for (const id of ['dweller_building_housing', 'dweller_building_hq']) {
      // een huisonderdeel op LOD0 met het kozijn en de muren tot boven de bovendorpel
      const withDoor = config.variants[id]!.parts.some(
        (p) =>
          p.type === 'house' &&
          (p.minLod ?? 0) === 0 &&
          (!p.select?.materials ||
            (p.select.materials.includes('Material.007') &&
              p.select.materials.includes('Material.001'))) &&
          (p.select?.yFrom ?? 0) * (maxY - minY) + minY <= door.floorY &&
          (p.select?.yTo ?? 1) * (maxY - minY) + minY >= door.lintelY,
      );
      expect(withDoor, id).toBe(true);
      const document = await io.readBinary(built.outputs.get(`${id}/lod0.glb`)!);
      const { max } = getBounds(document.getRoot().listScenes()[0]!);
      expect(max[1]!, `${id} nokhoogte`).toBeGreaterThanOrEqual(1.9 * 1.8);
    }
  });

  it('een dakdeel staat precies op zijn plek in het huis (zelfde schaal en plaats)', async () => {
    const id = 'dweller_building_housing';
    const parts = config.variants[id]!.parts.filter((p): p is HousePart => p.type === 'house');
    const whole = parts.find((p) => !p.select)!;
    const roof = parts.find((p) => p.select?.materials?.includes('Material.004'))!;
    const only = (part: HousePart): VariantsConfig => {
      const copy = deepCopy(config);
      copy.variants[id]!.parts = [{ ...part, maxLod: undefined, minLod: undefined } as HousePart];
      return copy;
    };
    const full = await generateBuilding(only(whole), id, 0, new Map([['house', source]]));
    const cap = await generateBuilding(only(roof), id, 0, new Map([['house', source]]));
    const a = getBounds(full.document.getRoot().listScenes()[0]!);
    const b = getBounds(cap.document.getRoot().listScenes()[0]!);
    // De dakvlakken liggen binnen de bounds van het hele huis, aan de bovenkant, niet naar het midden geschaald.
    expect(b.max[0]!).toBeLessThanOrEqual(a.max[0]! + 0.05);
    expect(b.min[0]!).toBeGreaterThanOrEqual(a.min[0]! - 0.05);
    expect(b.max[2]!).toBeLessThanOrEqual(a.max[2]! + 0.05);
    expect(b.min[2]!).toBeGreaterThanOrEqual(a.min[2]! - 0.05);
    expect(b.max[1]!).toBeLessThanOrEqual(a.max[1]! + 0.05);
    expect(b.max[1]!).toBeGreaterThan(a.max[1]! * 0.85);
    expect(b.min[1]!).toBeGreaterThan(a.max[1]! * 0.15);
  });
});

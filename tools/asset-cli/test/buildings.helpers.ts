// Shared setup of the building tests (buildings*.test.ts): the variants config, the building data and one build of
// all variants per test file that needs it.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBuildings, loadVariantsConfig, type BuildingsResult } from '../src/buildings.js';
import type { VariantsConfig } from '../src/variants.js';

export const srcDir = fileURLToPath(new URL('../../../assets/src/', import.meta.url));
export const variantsPath = join(srcDir, 'buildings', 'variants.json');
export const buildingsJson = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../../data/buildings.json', import.meta.url)), 'utf8'),
) as { id: string; footprint: { w: number; h: number }; visuals: { mesh: string } }[];

export const config = loadVariantsConfig(variantsPath);
export const ids = Object.keys(config.variants).sort();

/** Builds every variant of variants.json; each test file that needs the result calls it once in its beforeAll. */
export function buildAllVariants(): Promise<BuildingsResult> {
  return buildBuildings(config, srcDir, 'buildings/variants.json');
}

export function deepCopy(value: VariantsConfig): VariantsConfig {
  return JSON.parse(JSON.stringify(value)) as VariantsConfig;
}

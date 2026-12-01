// Searches camp sites for src/components/party/campSites.ts: a flat dry island footprint in the wanted biome, low land
// towards the camera, some relief around and nothing taller than the camp's height window.
// node scripts/find-camp-sites.mjs <biome> <generated/reports/biome_parameters/minecraft/overworld.json> [count] [minutes] [seed,seed...]
// Searches that find little can run in parallel, one process per set of seeds.
import assert from "node:assert/strict";
import fs from "node:fs";
import * as ds from "deepslate";

const [wanted, report, count = "2", minutes = "10", seeds] = process.argv.slice(2);
assert.ok(wanted && report, "usage: node scripts/find-camp-sites.mjs <biome> <overworld.json> [count] [minutes]");
const data = JSON.parse(fs.readFileSync(new URL("../src/assets/party/data/worldgen.json", import.meta.url), "utf8"));
const biomes = JSON.parse(fs.readFileSync(report, "utf8"));

for (const [id, j] of Object.entries(data.noises)) ds.WorldgenRegistries.NOISE.register(ds.Identifier.parse(id), () => ds.NormalNoise.fromJson(j));
for (const [id, j] of Object.entries(data.densityFunctions)) ds.WorldgenRegistries.DENSITY_FUNCTION.register(ds.Identifier.parse(id), () => ds.DensityFunction.fromJson(j));

const SIZE = 19; // the island's width
const PAD = 112; // terrain shown around it
const SEEDS = seeds?.split(",") ?? ["20261120", "1", "7", "424242", "2026", "111", "31337", "8675309"];
// These only grow high, on mountains or plateaus.
const MOUNTAIN = ["grove", "meadow", "cherry_grove", "pale_garden", "badlands", "wooded_badlands", "eroded_badlands", "savanna_plateau"].includes(wanted);
const MAX_GROUND = MOUNTAIN ? 140 : 92;
// Swamps lie at sea level, flat and half under water.
const SWAMP = ["swamp", "mangrove_swamp"].includes(wanted);
// Eroded badlands are low and flat; their pillars are added by the camp.
const MIN_GROUND = SWAMP ? 63 : wanted === "eroded_badlands" ? 64 : 67;
const MAX_WET = SWAMP ? 0.75 : 0.3;
const MIN_RELIEF = SWAMP || wanted === "eroded_badlands" ? 0 : [
  "snowy_plains", "sunflower_plains", "dappled_forest", "desert", "savanna", "savanna_plateau",
].includes(wanted) ? 2 : 6;

const NEARBY = [-27, 0, 27].flatMap((dx) => [-27, 0, 27].map((dz) => [dx, dz])).filter(([dx, dz]) => dx || dz);

const settings = { ...ds.NoiseGeneratorSettings.fromJson(data.settings), noise: { minY: 48, height: 144 } };
const generator = new ds.NoiseChunkGenerator(ds.MultiNoiseBiomeSource.fromJson(biomes), settings);

/** The ground level if the camp fits with its north-west corner at x/z, else null. */
const judge = (state, x, z) => {
  const height = (hx, hz) => generator.getBaseHeight(hx, hz, "OCEAN_FLOOR_WG", state);
  const biomeAt = (y) => generator.computeBiome(state, (x + 9) >> 2, y >> 2, (z + 9) >> 2).toString();
  // Cheapest test first; the biome is checked again at the ground once that is known.
  if (biomeAt(MOUNTAIN ? 100 : 72) !== `minecraft:${wanted}`) return null;
  const g = height(x + 9, z + 9);
  if (g < MIN_GROUND || g > MAX_GROUND || biomeAt(g) !== `minecraft:${wanted}`) return null;
  // Island footprint and a 2 block margin: never above the ground level, at most 3 below.
  for (let dx = -2; dx <= SIZE + 1; dx += 3) {
    for (let dz = -2; dz <= SIZE + 1; dz += 3) {
      const h = height(x + dx, z + dz);
      if (h > g || h < g - 3) return null;
    }
  }
  // The camera side (-x, +z) stays low.
  for (let r = 14; r <= 50; r += 6) {
    for (let a = 105; a <= 165; a += 15) {
      const t = (a * Math.PI) / 180;
      const h = height(Math.round(x + 9 + r * Math.cos(t)), Math.round(z + 9 + r * Math.sin(t)));
      if (h > g + 1 || h < g - 8) return null;
    }
  }
  // Whole region: nothing near the window top, mostly dry land, some relief behind the camp.
  let max = 0;
  let wet = 0;
  let n = 0;
  for (let dx = -PAD; dx < SIZE + PAD; dx += 12) {
    for (let dz = -PAD; dz < SIZE + PAD; dz += 12) {
      const h = height(x + dx, z + dz);
      if (h > g + 23) return null;
      max = Math.max(max, h);
      n++;
      if (h < 63) wet++;
    }
  }
  return wet / n > MAX_WET || max < g + MIN_RELIEF ? null : g;
};

const end = Date.now() + Number(minutes) * 60_000;
const states = new Map(SEEDS.map((seed) => [seed, new ds.RandomState(settings, BigInt(seed))]));
const found = [];
// One ring of every seed at a time, so close spots of any seed come first.
search: for (let ring = 0; ring < 80 && Date.now() < end; ring++) {
  for (const [seed, state] of states) {
    if (found.filter((s) => s.seed === seed).length > 0) continue;
    for (let i = -ring; i <= ring; i++) {
      for (let k = -ring; k <= ring; k++) {
        if (Math.max(Math.abs(i), Math.abs(k)) !== ring || found.some((s) => s.seed === seed)) continue;
        // Flat spots on mountains are small: try a few around each grid point.
        let x = i * 80;
        let z = k * 80;
        let groundY = judge(state, x, z);
        for (const [dx, dz] of MOUNTAIN ? NEARBY : []) {
          if (groundY !== null) break;
          x = i * 80 + dx;
          z = k * 80 + dz;
          groundY = judge(state, x, z);
        }
        if (groundY === null) continue;
        found.push({ seed, x, z });
        console.log(`  { seed: "${seed}", x: ${x}, z: ${z}, groundY: ${groundY}, biome: "${wanted}" },`);
        if (found.length >= Number(count)) break search;
      }
    }
    if (Date.now() >= end) break;
  }
}
console.log(wanted, "found", found.length);

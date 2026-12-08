import assert from "node:assert/strict";
import { test } from "node:test";
import { M } from "./campMask.ts";
import { FLOWERS } from "./campBiomes.ts";
import { B, buildTerrain, Voxels } from "./campTerrain.ts";

// Flat land at the island's ground level; the island is the 16x16 square around (32, 32).
const build = (biome) => {
  const mask = new Uint8Array(64 * 40 * 64);
  for (let y = 0; y < 16; y++) mask.fill(M.SOLID, y * 64 * 64, (y + 1) * 64 * 64);
  const v = new Voxels(64, 40, 64);
  v.set(32, 16, 32, B.CAMPFIRE);
  buildTerrain(v, { x0: 24, x1: 40, z0: 24, z1: 40, groundY: 16, seaY: 13, flatDir: [0, 1], biome, fireflies: false, terrain: mask });
  return v;
};

/** [x, z] of every island column whose centre is within `[min, max]` blocks of the camp's middle. */
const ring = (min, max) => {
  const out = [];
  for (let z = 24; z < 40; z++) {
    for (let x = 24; x < 40; x++) {
      const d = Math.hypot(x + 0.5 - 32, z + 0.5 - 32);
      if (d >= min && d <= max) out.push([x, z]);
    }
  }
  return out;
};

const PLANTS = [B.SHORT_GRASS, ...FLOWERS.map((_, i) => B.FLOWER0 + i)];

test("plants creep onto the island beyond the bare middle, never into it", () => {
  const v = build("plains");
  const plantsIn = (cols) => cols.filter(([x, z]) => PLANTS.includes(v.get(x, 16, z))).length;
  assert.equal(plantsIn(ring(0, 6.2)), 0);
  assert.ok(plantsIn(ring(6.3, 20)) > 0);
});

test("podzol ground on the island gets grass patches like the land around it, but not in the bare middle", () => {
  const v = build("old_growth_pine_taiga");
  const top = ([x, z]) => v.get(x, 15, z);
  assert.ok(ring(0, 6.2).every((c) => top(c) === B.PODZOL));
  assert.ok(ring(6.3, 20).some((c) => top(c) === B.GRASS));
  assert.ok(ring(6.3, 20).some((c) => top(c) === B.PODZOL));
});

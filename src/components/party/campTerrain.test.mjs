import assert from "node:assert/strict";
import { test } from "node:test";
import { M, placeSlab } from "./campMask.ts";
import { CAMP_BIOMES, CARPETS, FLOWERS, TALL_PLANTS } from "./campBiomes.ts";
import { B, buildTerrain, Voxels } from "./campTerrain.ts";

// Flat land at the island's ground level, with a lake in one corner and an overhang next to it.
const terrain = () => {
  const mask = new Uint8Array(64 * 40 * 64);
  for (let y = 0; y < 16; y++) {
    for (let z = 0; z < 64; z++) {
      for (let x = 0; x < 64; x++) mask[(y * 64 + z) * 64 + x] = x < 8 && z < 8 && y >= 10 ? (y < 13 ? M.FLUID : M.AIR) : M.SOLID;
    }
  }
  mask[(20 * 64 + 12) * 64 + 4] = M.SOLID;
  return mask;
};

const OPTIONS = { x0: 24, x1: 40, z0: 24, z1: 40, groundY: 16, seaY: 13, flatDir: [0, 1], biome: "plains", fireflies: true };

const build = (overrides = {}) => {
  const v = new Voxels(64, 40, 64);
  v.set(32, 16, 32, B.CAMPFIRE);
  buildTerrain(v, { ...OPTIONS, terrain: terrain(), ...overrides });
  return v;
};

/** Every [x, y, z] holding `id`. */
const cells = (v, id) => {
  const out = [];
  for (let y = 0; y < v.H; y++) for (let z = 0; z < v.D; z++) for (let x = 0; x < v.W; x++) if (v.get(x, y, z) === id) out.push([x, y, z]);
  return out;
};
const inIsland = ([x, , z]) => x >= 24 && x < 40 && z >= 24 && z < 40;
const has = (v, ...ids) => ids.map((id) => v.ids.includes(id));

test("out of season the same spots hold plain bushes", () => {
  const on = build();
  const off = build({ fireflies: false });
  assert.ok(on.ids.includes(B.FIREFLY_BUSH));
  assert.deepEqual(off.ids, on.ids.map((id) => (id === B.FIREFLY_BUSH ? B.BUSH : id)));
});

test("each biome grows its own trees and plants, and only cold ones get snow", () => {
  const ids = [B.LOG, B.SPRUCE_LOG, B.FERN, B.SNOW, B.SNOWY_GRASS, B.BUSH];
  assert.deepEqual(has(build({ biome: "birch_forest", fireflies: false }), ...ids), [true, false, false, false, false, true]);
  assert.deepEqual(has(build({ biome: "taiga", fireflies: false }), ...ids), [false, true, true, false, false, true]);
  assert.deepEqual(has(build({ biome: "snowy_taiga", fireflies: false }), ...ids), [false, true, true, true, true, false]);
  assert.deepEqual(has(build({ biome: "snowy_plains" }), B.FERN, B.BUSH, B.FIREFLY_BUSH, B.SHORT_GRASS), [false, false, false, false]);
});

test("spring biomes grow their own flowers", () => {
  const flowers = FLOWERS.map((_, i) => B.FLOWER0 + i);
  const count = (v, ids) => ids.reduce((n, id) => n + cells(v, id).length, 0);
  const cherry = build({ biome: "cherry_grove" });
  assert.deepEqual(has(cherry, B.CARPET0 + CARPETS.indexOf("pink_petals")), [true]);
  assert.equal(count(cherry, flowers), 0);
  assert.ok(count(build({ biome: "flower_forest" }), flowers) > count(build({ biome: "meadow" }), flowers));
  assert.deepEqual(has(build({ biome: "meadow" }), B.CARPET0 + CARPETS.indexOf("wildflowers")), [true]);
  // Both halves of a two-block plant stand on grass.
  const v = build({ biome: "flower_forest" });
  const tall = TALL_PLANTS.flatMap((_, i) => cells(v, B.TALL0 + 2 * i).map(([x, y, z]) => [x, y, z, B.TALL0 + 2 * i]));
  assert.ok(tall.length > 0);
  assert.ok(tall.every(([x, y, z, id]) => v.get(x, y + 1, z) === id + 1 && v.get(x, y - 1, z) === B.GRASS));
});

test("only the sunflower plains grow sunflowers", () => {
  const lower = B.TALL0 + 2 * TALL_PLANTS.indexOf("sunflower");
  assert.deepEqual(has(build({ biome: "sunflower_plains" }), lower, lower + 1), [true, true]);
  assert.deepEqual(has(build({ biome: "plains" }), lower), [false]);
});

test("autumn biomes have their ground, litter and mushrooms", () => {
  const litter = B.CARPET0 + CARPETS.indexOf("leaf_litter");
  assert.deepEqual(has(build({ biome: "dark_forest" }), litter, B.BROWN_MUSHROOM, B.PODZOL), [true, true, false]);
  assert.deepEqual(has(build({ biome: "dappled_forest" }), litter, B.RED_SHRUB), [true, true]);
  const taiga = build({ biome: "old_growth_pine_taiga" });
  assert.deepEqual(has(taiga, B.PODZOL, B.TALL0 + 2 * TALL_PLANTS.indexOf("large_fern"), litter), [true, true, false]);
  assert.equal(taiga.get(32, 15, 32), B.PODZOL);
});

test("the pale garden has pale moss, hanging moss and eyeblossoms", () => {
  const mask = new Uint8Array(192 * 40 * 192);
  mask.fill(1, 0, 16 * 192 * 192);
  const v = new Voxels(192, 40, 192);
  buildTerrain(v, { ...OPTIONS, terrain: mask, biome: "pale_garden" });
  assert.deepEqual(has(v, B.PALE_MOSS, B.GRASS, B.MOSS_CARPET, B.HANGING_MOSS, B.HANGING_MOSS_TIP, B.EYEBLOSSOM), [true, true, true, true, true, true]);
  assert.equal(v.get(32, 15, 32), B.PALE_MOSS);
  // Every strand hangs from pale oak leaves or from the strand above it, and ends in a tip.
  for (const id of [B.HANGING_MOSS, B.HANGING_MOSS_TIP]) {
    for (const [x, y, z] of cells(v, id)) assert.ok([B.PALE_OAK_LEAVES, B.HANGING_MOSS].includes(v.get(x, y + 1, z)), `${x} ${y} ${z}`);
  }
  for (const [x, y, z] of cells(v, B.HANGING_MOSS)) assert.ok([B.HANGING_MOSS, B.HANGING_MOSS_TIP].includes(v.get(x, y - 1, z)));
});

test("equator biomes have bamboo, melons, vines, lily pads and mud", () => {
  const vines = (v) => [0, 1, 2, 3].reduce((n, turn) => n + cells(v, B.VINE0 + turn).length, 0);
  const mask = new Uint8Array(192 * 40 * 192);
  mask.fill(1, 0, 16 * 192 * 192);
  const jungle = new Voxels(192, 40, 192);
  buildTerrain(jungle, { ...OPTIONS, terrain: mask, biome: "jungle" });
  assert.deepEqual(has(jungle, B.BAMBOO, B.BAMBOO_LARGE, B.MELON, B.LILY_PAD), [true, true, true, false]);
  assert.ok(vines(jungle) > 0);
  // The lake in the corner: no sand around it, pads on its surface, shallow floor and no beach.
  const swamp = build({ biome: "swamp" });
  assert.deepEqual(has(swamp, B.SAND, B.LILY_PAD, B.BLUE_ORCHID, B.MUD), [false, true, true, false]);
  for (const [x, y, z] of cells(swamp, B.LILY_PAD)) assert.equal(swamp.get(x, y - 1, z), B.WATER);
  const mangrove = build({ biome: "mangrove_swamp" });
  assert.deepEqual(has(mangrove, B.SAND, B.GRASS, B.MUD, B.LILY_PAD), [false, false, true, true]);
  assert.equal(mangrove.get(32, 15, 32), B.MUD);
  const grove = new Voxels(192, 40, 192);
  buildTerrain(grove, { ...OPTIONS, terrain: mask.fill(1, 0, 16 * 192 * 192), biome: "mangrove_swamp" });
  assert.ok(grove.ids.includes(B.MANGROVE_ROOTS));
});

test("dry biomes have sand, terracotta, pillars and cacti", () => {
  const field = (biome) => {
    const mask = new Uint8Array(192 * 40 * 192);
    mask.fill(1, 0, 16 * 192 * 192);
    const v = new Voxels(192, 40, 192);
    buildTerrain(v, { ...OPTIONS, terrain: mask, biome });
    return v;
  };
  const desert = field("desert");
  assert.deepEqual(has(desert, B.GRASS, B.CACTUS, B.DEAD_BUSH, B.SHORT_DRY_GRASS, B.BUSH, B.FIREFLY_BUSH), [false, true, true, true, false, false]);
  assert.equal(desert.get(32, 15, 32), B.SAND);
  assert.equal(desert.get(32, 14, 32), B.SANDSTONE);
  // Every cactus stands on sand or cactus with no solid block or cactus beside it.
  for (const [x, y, z] of cells(desert, B.CACTUS)) {
    assert.ok([B.SAND, B.CACTUS].includes(desert.get(x, y - 1, z)));
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const side = desert.get(x + dx, y, z + dz);
      assert.ok(!Voxels.opaque(side) && side !== B.CACTUS);
    }
  }
  const badlands = field("badlands");
  assert.deepEqual(has(badlands, B.RED_SAND, B.TERRACOTTA0, B.TERRACOTTA0 + 1, B.GRASS, B.SAND), [true, true, true, false, false]);
  assert.deepEqual(has(field("wooded_badlands"), B.GRASS, B.COARSE_DIRT, B.OAK_LEAVES), [true, true, true]);
  // Pillars rise above the flat ground, away from the camp.
  const eroded = field("eroded_badlands");
  const above = [0, 1, 2, 3, 4, 5, 6].flatMap((i) => cells(eroded, B.TERRACOTTA0 + i)).filter(([, y]) => y >= 20);
  assert.ok(above.length > 0);
  assert.ok(above.every((c) => !inIsland(c)));
  assert.ok(field("savanna").ids.includes(B.ACACIA_LOG));
});

test("block ids do not overlap", () => {
  const spans = { CARPET0: CARPETS.length, FLOWER0: FLOWERS.length, TALL0: 2 * TALL_PLANTS.length, SHELF0: 4, VINE0: 4, TERRACOTTA0: 7 };
  const ids = Object.entries(B).flatMap(([name, id]) => Array.from({ length: spans[name] ?? 1 }, (_, i) => id + i));
  assert.equal(new Set(ids).size, ids.length);
});

test("every biome grows exactly its own kinds of tree", () => {
  const leaves = {
    birch: B.LEAVES, oak: B.OAK_LEAVES, spruce: B.SPRUCE_LEAVES, cherry: B.CHERRY_LEAVES, dark_oak: B.DARK_OAK_LEAVES,
    pine: B.SPRUCE_LEAVES, orange_poplar: B.ORANGE_LEAVES, red_poplar: B.RED_LEAVES, yellow_poplar: B.YELLOW_LEAVES,
    pale_oak: B.PALE_OAK_LEAVES, jungle: B.JUNGLE_LEAVES, jungle_bush: B.OAK_LEAVES, mega_jungle: B.JUNGLE_LEAVES,
    swamp_oak: B.OAK_LEAVES, mangrove: B.MANGROVE_LEAVES, acacia: B.ACACIA_LEAVES,
  };
  // A wide flat field, so that even sparse trees show up.
  const size = 192;
  for (const [biome, { tree }] of Object.entries(CAMP_BIOMES)) {
    const mask = new Uint8Array(size * 40 * size);
    mask.fill(1, 0, 16 * size * size);
    const v = new Voxels(size, 40, size);
    buildTerrain(v, { ...OPTIONS, terrain: mask, biome });
    const grown = new Set(tree.kinds.map((kind) => leaves[kind]));
    for (const id of new Set(Object.values(leaves))) assert.equal(v.ids.includes(id), grown.has(id), `${biome} ${id}`);
  }
});

test("snow covers the land, the treetops and the camp's rim, but neither the camp's middle nor water", () => {
  const v = build({ biome: "snowy_taiga" });
  const snow = cells(v, B.SNOW);
  const fromCentre = ([x, , z]) => Math.hypot(x + 0.5 - 32, z + 0.5 - 32);
  assert.ok(snow.every((c) => fromCentre(c) > 6.2));
  // Ragged rim: the island holds snow, every cell past the fade does, and some inside the fade do not.
  assert.ok(snow.some(inIsland));
  const snowed = new Set(snow.map(([x, , z]) => `${x},${z}`));
  const rim = [];
  for (let x = 24; x < 40; x++) for (let z = 24; z < 40; z++) rim.push([x, 0, z]);
  assert.ok(rim.filter((c) => fromCentre(c) > 8.7).every(([x, , z]) => snowed.has(`${x},${z}`)));
  assert.ok(rim.some((c) => fromCentre(c) > 6.2 && fromCentre(c) <= 8.7 && !snowed.has(`${c[0]},${c[2]}`)));
  assert.ok(snow.every(([x, y, z]) => ![B.AIR, B.WATER, B.SNOW].includes(v.get(x, y - 1, z))));
  assert.ok(snow.some(([x, y, z]) => v.get(x, y - 1, z) === B.SPRUCE_LEAVES));
  // Grass under snow shows its snowy side, like the camp's own ground.
  assert.equal(v.get(32, 15, 32), B.SNOWY_GRASS);
  assert.equal(v.get(50, v.top(50, 50) - 1, 50) === B.GRASS, false);
});

test("buildTerrain is deterministic and lights the grid", () => {
  const a = build();
  const b = build();
  assert.deepEqual(a.ids, b.ids);
  assert.deepEqual(a.skyLight, b.skyLight);
  assert.deepEqual(a.blockLight, b.blockLight);
  assert.equal(a.get(32, 16, 32), B.CAMPFIRE);
  assert.deepEqual(a.light(32, 16, 32), [15, 15]);
  assert.equal(a.get(32, 15, 32), B.GRASS);
  assert.deepEqual(a.light(32, 15, 32), [0, 0]);
});

test("the generated shape is painted from its surface down", () => {
  const v = build();
  assert.deepEqual([15, 14, 12, 11].map((y) => v.get(50, y, 50)), [B.GRASS, B.DIRT, B.DIRT, B.STONE]);
  assert.deepEqual([13, 12, 9, 7].map((y) => v.get(2, y, 2)), [B.AIR, B.WATER, B.SAND, B.SAND]);
  assert.equal(v.get(4, 20, 12), B.GRASS);
  assert.equal(v.get(4, 15, 12), B.STONE);
});

test("hills and pits next to the island ease into its ground level", () => {
  const mask = terrain();
  const column = (x, z, top) => {
    for (let y = 0; y < 40; y++) mask[(y * 64 + z) * 64 + x] = y < top ? M.SOLID : M.AIR;
  };
  column(41, 32, 30); // a cliff right beside the island
  column(22, 32, 4); // a trench on the other side
  column(52, 32, 30); // half way out
  column(63, 32, 30); // beyond the blend
  const v = new Voxels(64, 40, 64);
  buildTerrain(v, { ...OPTIONS, terrain: mask });
  const surface = (x) => {
    let y = 39;
    while (![B.GRASS, B.DIRT, B.STONE, B.SAND].includes(v.get(x, y, 32))) y--;
    return y + 1;
  };
  assert.equal(surface(41), 16);
  assert.equal(surface(22), 16);
  assert.ok(surface(52) > 16 && surface(52) < 30);
  assert.equal(surface(63), 30);
});

test("a grid rebuilt from transferred arrays reads the same", () => {
  const a = build();
  const data = structuredClone({ ids: a.ids, blockLight: a.blockLight, skyLight: a.skyLight });
  const b = new Voxels(a.W, a.H, a.D, data);
  assert.equal(b.get(32, 16, 32), B.CAMPFIRE);
  assert.deepEqual(b.light(32, 16, 32), a.light(32, 16, 32));
});

test("placeSlab puts a slab at its z range", () => {
  const mask = new Uint8Array(2 * 2 * 3);
  placeSlab(mask, [2, 2, 3], { z0: 1, z1: 3, cells: Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]) });
  assert.deepEqual([...mask], [0, 0, 1, 2, 3, 4, 0, 0, 5, 6, 7, 8]);
});

import { CAMP_BIOMES, CARPETS, FLOWERS, isSnowy, TALL_PLANTS, type CampBiome, type CampBiomeId, type TreeKind } from "./campBiomes.ts";
import { M } from "./campMask.ts";

/** Block ids of the camp's voxel grid. */
export const B = {
  AIR: 0,
  GRASS: 1,
  DIRT: 2,
  PATH: 3,
  STONE: 4,
  SAND: 5,
  WATER: 6,
  LOG: 7,
  LEAVES: 8,
  SHORT_GRASS: 9,
  CAMPFIRE: 10,
  /** block/cross_emissive; light level 2 (Blocks.FIREFLY_BUSH) and fireflies at night. */
  FIREFLY_BUSH: 11,
  /** The plain bush standing where fireflies are out of season. */
  BUSH: 12,
  /** grass_block with snowy=true. */
  SNOWY_GRASS: 13,
  SPRUCE_LOG: 14,
  SPRUCE_LEAVES: 15,
  /** One snow layer, 2/16 tall. */
  SNOW: 16,
  FERN: 17,
  BERRY_BUSH: 18,
  OAK_LOG: 19,
  OAK_LEAVES: 20,
  CHERRY_LOG: 21,
  CHERRY_LEAVES: 22,
  /** CARPETS, in order. */
  CARPET0: 23,
  /** FLOWERS, in order. */
  FLOWER0: 26,
  /** TALL_PLANTS, in order, a lower then an upper half each. */
  TALL0: 37,
  DARK_OAK_LOG: 49,
  DARK_OAK_LEAVES: 50,
  POPLAR_LOG: 51,
  ORANGE_LEAVES: 52,
  RED_LEAVES: 53,
  YELLOW_LEAVES: 54,
  PODZOL: 55,
  COARSE_DIRT: 56,
  BROWN_MUSHROOM: 57,
  RED_MUSHROOM: 58,
  RED_SHRUB: 59,
  /** Shelf mushrooms, by the blockstate's quarter turns (facing north, east, south, west). */
  SHELF0: 60,
  PALE_OAK_LOG: 64,
  PALE_OAK_LEAVES: 65,
  PALE_MOSS: 66,
  /** pale_moss_carpet, 1/16 tall. */
  MOSS_CARPET: 67,
  HANGING_MOSS: 68,
  HANGING_MOSS_TIP: 69,
  /** Closed by day, open and glowing at night. */
  EYEBLOSSOM: 70,
  JUNGLE_LOG: 71,
  JUNGLE_LEAVES: 72,
  MANGROVE_LOG: 73,
  MANGROVE_LEAVES: 74,
  MANGROVE_ROOTS: 75,
  MUD: 76,
  PACKED_MUD: 77,
  /** A bare bamboo stalk, and the stalks carrying small and large leaves. */
  BAMBOO: 78,
  BAMBOO_SMALL: 79,
  BAMBOO_LARGE: 80,
  MELON: 81,
  LILY_PAD: 82,
  BLUE_ORCHID: 83,
  /** Vines, by quarter turns: the block they cling to is north, east, south, west. */
  VINE0: 84,
  ACACIA_LOG: 88,
  ACACIA_LEAVES: 89,
  SANDSTONE: 90,
  RED_SAND: 91,
  RED_SANDSTONE: 92,
  SMOOTH_SANDSTONE: 93,
  SMOOTH_RED_SANDSTONE: 94,
  /** TERRACOTTAS, in order. */
  TERRACOTTA0: 95,
  CACTUS: 102,
  DEAD_BUSH: 103,
  SHORT_DRY_GRASS: 104,
  TALL_DRY_GRASS: 105,
} as const;

export const TERRACOTTAS = [
  "terracotta", "orange_terracotta", "yellow_terracotta", "brown_terracotta", "red_terracotta", "white_terracotta",
  "light_gray_terracotta",
] as const;

/** Badlands layers from the bottom up, repeating: indexes into TERRACOTTAS. */
const BANDS = [0, 0, 1, 0, 2, 1, 0, 0, 3, 1, 0, 4, 4, 0, 1, 6, 5, 6, 0, 1, 2, 0, 3, 0];

/** The camp's ground in dry biomes, in place of grass block, dirt and dirt path. */
export const SANDY = {
  sand: { top: B.SAND, under: B.SANDSTONE, path: B.SMOOTH_SANDSTONE },
  red_sand: { top: B.RED_SAND, under: B.RED_SANDSTONE, path: B.SMOOTH_RED_SANDSTONE },
} as const;

/** Where a shelf mushroom sits relative to its trunk, by quarter turns. */
const SHELF_SIDES = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const;

/** Blocks that rain and the sky-height lookup pass through. */
const THIN: ReadonlySet<number> = new Set([
  B.AIR, B.SHORT_GRASS, B.CAMPFIRE, B.FIREFLY_BUSH, B.BUSH, B.SNOW, B.FERN, B.BERRY_BUSH,
  ...CARPETS.map((_, i) => B.CARPET0 + i),
  ...FLOWERS.map((_, i) => B.FLOWER0 + i),
  ...TALL_PLANTS.flatMap((_, i) => [B.TALL0 + 2 * i, B.TALL0 + 2 * i + 1]),
  B.BROWN_MUSHROOM, B.RED_MUSHROOM, B.RED_SHRUB,
  ...SHELF_SIDES.map((_, i) => B.SHELF0 + i),
  B.MOSS_CARPET, B.HANGING_MOSS, B.HANGING_MOSS_TIP, B.EYEBLOSSOM,
  B.BAMBOO, B.BAMBOO_SMALL, B.BAMBOO_LARGE, B.LILY_PAD, B.BLUE_ORCHID,
  ...SHELF_SIDES.map((_, i) => B.VINE0 + i),
  B.DEAD_BUSH, B.SHORT_DRY_GRASS, B.TALL_DRY_GRASS,
]);

const LOGS: ReadonlySet<number> = new Set([B.LOG, B.SPRUCE_LOG, B.OAK_LOG, B.CHERRY_LOG, B.DARK_OAK_LOG, B.POPLAR_LOG, B.PALE_OAK_LOG, B.JUNGLE_LOG, B.MANGROVE_LOG, B.ACACIA_LOG]);
const LEAVES: ReadonlySet<number> = new Set([
  B.LEAVES, B.SPRUCE_LEAVES, B.OAK_LEAVES, B.CHERRY_LEAVES, B.DARK_OAK_LEAVES, B.ORANGE_LEAVES, B.RED_LEAVES, B.YELLOW_LEAVES,
  B.PALE_OAK_LEAVES, B.JUNGLE_LEAVES, B.MANGROVE_LEAVES,
  B.ACACIA_LEAVES,
]);

/** The grid's three arrays, as passed to and from the terrain worker. */
export type VoxelData = Pick<Voxels, "ids" | "blockLight" | "skyLight">;

/** A dense block grid with vanilla-style sky and block light. Outside the grid is open sky above and solid ground below. */
export class Voxels {
  readonly ids: Uint8Array;
  readonly blockLight: Uint8Array;
  readonly skyLight: Uint8Array;
  readonly W: number;
  readonly H: number;
  readonly D: number;

  constructor(W: number, H: number, D: number, data?: VoxelData) {
    this.W = W;
    this.H = H;
    this.D = D;
    const n = W * H * D;
    this.ids = data?.ids ?? new Uint8Array(n);
    this.blockLight = data?.blockLight ?? new Uint8Array(n);
    this.skyLight = data?.skyLight ?? new Uint8Array(n);
  }

  /** Full opaque cubes: cull neighbours' faces, block all light. */
  static opaque(id: number): boolean {
    return (
      id === B.GRASS || id === B.SNOWY_GRASS || id === B.PODZOL || id === B.COARSE_DIRT || id === B.DIRT || id === B.STONE ||
      id === B.SAND || id === B.PALE_MOSS || id === B.MUD || id === B.PACKED_MUD ||
      id === B.MELON || (id >= B.SANDSTONE && id < B.TERRACOTTA0 + TERRACOTTAS.length) || LOGS.has(id)
    );
  }

  static leaves(id: number): boolean {
    return LEAVES.has(id);
  }

  /**
   * Whether a block in this neighbour cell hides the face of ours pointing at it. The dirt path (15/16 tall), the
   * snow layer and the moss carpet only have a full face at the bottom.
   */
  static occludes(neighbour: number, face: string): boolean {
    return Voxels.opaque(neighbour) || ((neighbour === B.PATH || neighbour === B.SNOW || neighbour === B.MOSS_CARPET) && face === "up");
  }

  /** Light filtered per block: leaves and water take one extra level. */
  static lightBlock(id: number): number {
    return Voxels.opaque(id) ? 15 : Voxels.leaves(id) || id === B.WATER ? 1 : 0;
  }

  private index(x: number, y: number, z: number): number {
    return (y * this.D + z) * this.W + x;
  }

  inside(x: number, y: number, z: number): boolean {
    return x >= 0 && y >= 0 && z >= 0 && x < this.W && y < this.H && z < this.D;
  }

  get(x: number, y: number, z: number): number {
    if (y >= this.H) return B.AIR;
    if (!this.inside(x, y, z)) return B.STONE;
    return this.ids[this.index(x, y, z)];
  }

  set(x: number, y: number, z: number, id: number): void {
    if (this.inside(x, y, z)) this.ids[this.index(x, y, z)] = id;
  }

  /** AO shade source: blocks with a full collision box (leaves included) darken corners to 0.2. */
  occludesAo(x: number, y: number, z: number): boolean {
    const id = this.get(x, y, z);
    return Voxels.opaque(id) || Voxels.leaves(id);
  }

  /** [block, sky] light levels. */
  light(x: number, y: number, z: number): [number, number] {
    if (y >= this.H) return [0, 15];
    if (!this.inside(x, y, z)) return y < 0 ? [0, 0] : [0, 15];
    const i = this.index(x, y, z);
    return [this.blockLight[i], this.skyLight[i]];
  }

  /** Grid y just above the highest block that stops rain in this column. */
  top(x: number, z: number): number {
    for (let y = this.H - 1; y >= 0; y--) {
      if (!THIN.has(this.get(x, y, z))) return y + 1;
    }
    return 0;
  }

  /** Sky light pours straight down from 15, then both kinds spread one level per step (vanilla light engine, simplified to one pass). */
  /** `blockSources`: [x, y, z, light level] of each light-emitting block. */
  computeLight(blockSources: Array<[number, number, number, number]>): void {
    const { W, H, D } = this;
    const queue: number[] = [];
    for (let z = 0; z < D; z++) {
      for (let x = 0; x < W; x++) {
        let level = 15;
        for (let y = H - 1; y >= 0; y--) {
          const i = this.index(x, y, z);
          level = Math.max(0, level - Voxels.lightBlock(this.ids[i]));
          this.skyLight[i] = level;
          if (level > 1) queue.push(i);
        }
      }
    }
    this.spread(this.skyLight, queue);
    const blockQueue: number[] = [];
    for (const [x, y, z, level] of blockSources) {
      const i = this.index(x, y, z);
      this.blockLight[i] = Math.max(this.blockLight[i], level);
      blockQueue.push(i);
    }
    this.spread(this.blockLight, blockQueue);
  }

  private spread(levels: Uint8Array, queue: number[]): void {
    const { W, H, D } = this;
    const plane = W * D;
    for (let q = 0; q < queue.length; q++) {
      const i = queue[q];
      const l = levels[i];
      if (l <= 1) continue;
      const x = i % W;
      const z = Math.floor(i / W) % D;
      const y = Math.floor(i / plane);
      const neighbours = [
        x > 0 ? i - 1 : -1,
        x < W - 1 ? i + 1 : -1,
        z > 0 ? i - W : -1,
        z < D - 1 ? i + W : -1,
        y > 0 ? i - plane : -1,
        y < H - 1 ? i + plane : -1,
      ];
      for (const n of neighbours) {
        if (n < 0) continue;
        const id = this.ids[n];
        if (Voxels.opaque(id)) continue;
        const nl = l - Math.max(1, Voxels.lightBlock(id));
        if (nl > levels[n]) {
          levels[n] = nl;
          queue.push(n);
        }
      }
    }
  }
}

/* ---------- decoration noise ---------- */

const SEED = 20261120;

/** Deterministic 0..1 hash of an integer cell. */
const hash = (x: number, z: number, salt: number): number => {
  let h = Math.imul(x, 374761393) ^ Math.imul(z, 668265263) ^ Math.imul(salt + SEED, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/* ---------- trees ---------- */

/** Spruce leaf radius, top layer first. */
const SPRUCE_RADII = [0, 1, 0, 1, 2, 1, 2, 3, 2, 3];
/** Cherry canopy radius, top layer first. */
const CHERRY_RADII = [2, 3, 4, 3];
/** Old growth pine crown radius, top layer first. */
const PINE_RADII = [0, 1, 1, 2, 1, 2, 3, 2, 3];
/** Dark oak canopy radius, top layer first. */
const DARK_OAK_RADII = [2, 4, 3];

/** `wide`: the trunk is 2x2 and needs level ground. `wades`: may stand in shallow water. */
const TREES: Record<TreeKind, { log: number; leaves: number; height: [min: number, spread: number]; wide?: boolean; wades?: boolean }> = {
  birch: { log: B.LOG, leaves: B.LEAVES, height: [5, 3] },
  oak: { log: B.OAK_LOG, leaves: B.OAK_LEAVES, height: [4, 3] },
  spruce: { log: B.SPRUCE_LOG, leaves: B.SPRUCE_LEAVES, height: [6, 4] },
  cherry: { log: B.CHERRY_LOG, leaves: B.CHERRY_LEAVES, height: [5, 3] },
  dark_oak: { log: B.DARK_OAK_LOG, leaves: B.DARK_OAK_LEAVES, height: [6, 3], wide: true },
  pine: { log: B.SPRUCE_LOG, leaves: B.SPRUCE_LEAVES, height: [14, 7], wide: true },
  orange_poplar: { log: B.POPLAR_LOG, leaves: B.ORANGE_LEAVES, height: [9, 4] },
  red_poplar: { log: B.POPLAR_LOG, leaves: B.RED_LEAVES, height: [9, 4] },
  yellow_poplar: { log: B.POPLAR_LOG, leaves: B.YELLOW_LEAVES, height: [9, 4] },
  pale_oak: { log: B.PALE_OAK_LOG, leaves: B.PALE_OAK_LEAVES, height: [6, 3], wide: true },
  jungle: { log: B.JUNGLE_LOG, leaves: B.JUNGLE_LEAVES, height: [5, 6] },
  jungle_bush: { log: B.JUNGLE_LOG, leaves: B.OAK_LEAVES, height: [1, 1] },
  mega_jungle: { log: B.JUNGLE_LOG, leaves: B.JUNGLE_LEAVES, height: [13, 9], wide: true },
  swamp_oak: { log: B.OAK_LOG, leaves: B.OAK_LEAVES, height: [5, 4], wades: true },
  mangrove: { log: B.MANGROVE_LOG, leaves: B.MANGROVE_LEAVES, height: [7, 5], wades: true },
  acacia: { log: B.ACACIA_LOG, leaves: B.ACACIA_LEAVES, height: [5, 3] },
};

/** Mega jungle crown radius, top layer first. */
const MEGA_JUNGLE_RADII = [2, 3, 4];

/** Puts a mangrove root in an open or flooded cell; false once something solid is there. */
const root = (v: Voxels, x: number, y: number, z: number): boolean => {
  const id = v.get(x, y, z);
  if (id !== B.AIR && id !== B.WATER) return false;
  v.set(x, y, z, B.MANGROVE_ROOTS);
  return true;
};

/**
 * Hand-made shapes standing on grid height `h`.
 * Birch and oak: two wide leaf layers, two narrow ones, corners randomly trimmed.
 * Spruce: a cone of alternating narrow and wide layers.
 * Cherry: a broad flat canopy with a ragged rim and strands hanging under it.
 * Dark oak: a 2x2 trunk under a broad low canopy. Pine: a 2x2 trunk bare up to a crown at the top.
 * Poplar: a tall narrow crown, sometimes with shelf mushrooms on the trunk below it.
 * Pale oak: dark oak's shape with strands of hanging moss under the canopy.
 * Jungle: oak's shape. Jungle bush: a log in a mound of oak leaves. Swamp oak: a wider oak. Mangrove: a ragged crown on a
 * trunk held up by prop roots. Acacia: a leaning, sometimes forked trunk under flat crowns.
 */
const plantTree = (v: Voxels, kind: TreeKind, x: number, h: number, z: number, height: number) => {
  const { log, leaves } = TREES[kind];
  const topY = h + height;
  const leaf = (lx: number, y: number, lz: number) => {
    if (v.get(x + lx, y, z + lz) === B.AIR) v.set(x + lx, y, z + lz, leaves);
  };
  const layer = (y: number, rad: number, keep: (lx: number, lz: number) => boolean) => {
    for (let lz = -rad; lz <= rad; lz++) {
      for (let lx = -rad; lx <= rad; lx++) if (keep(lx, lz)) leaf(lx, y, lz);
    }
  };
  /** A rounded layer around a 2x2 trunk. */
  const wideLayer = (y: number, rad: number) => {
    for (let lz = -rad; lz <= rad + 1; lz++) {
      for (let lx = -rad; lx <= rad + 1; lx++) if (Math.hypot(lx - 0.5, lz - 0.5) <= rad + 0.8) leaf(lx, y, lz);
    }
  };
  if (kind === "dark_oak" || kind === "pale_oak") {
    DARK_OAK_RADII.forEach((rad, down) => wideLayer(topY + 1 - down, rad));
  } else if (kind === "pine") {
    PINE_RADII.forEach((rad, down) => wideLayer(topY + 1 - down, rad));
  } else if (kind === "mega_jungle") {
    MEGA_JUNGLE_RADII.forEach((rad, down) => wideLayer(topY + 1 - down, rad));
  } else if (kind === "jungle_bush") {
    [2, 1].forEach((rad, up) =>
      layer(h + up, rad, (lx, lz) => Math.abs(lx) !== rad || Math.abs(lz) !== rad || hash(x + lx, z + lz, h + up) < 0.5));
  } else if (kind === "swamp_oak") {
    for (let y = topY - 3; y <= topY; y++) {
      const rad = y >= topY - 1 ? 2 : 3;
      layer(y, rad, (lx, lz) => Math.abs(lx) !== rad || Math.abs(lz) !== rad);
    }
  } else if (kind === "mangrove") {
    for (let y = topY - 2; y <= topY + 1; y++) {
      layer(y, 3, (lx, lz) => Math.hypot(lx, lz) <= 3.2 && hash(x + lx, z + lz, y) < (y > topY ? 0.35 : 0.65));
    }
  } else if (kind.endsWith("_poplar")) {
    for (let y = h + 3; y <= topY + 1; y++) {
      const rad = y >= topY ? (y > topY ? 0 : 1) : y === h + 3 || y >= topY - 2 ? 1 : 2;
      layer(y, rad, (lx, lz) => rad === 0 || Math.abs(lx) !== rad || Math.abs(lz) !== rad || hash(x + lx, z + lz, y) < 0.25);
    }
    SHELF_SIDES.forEach(([dx, dz], turn) => {
      const y = h + 1 + (turn & 1);
      if (hash(x + dx, z + dz, 24) < 0.12 && v.get(x + dx, y, z + dz) === B.AIR) v.set(x + dx, y, z + dz, B.SHELF0 + turn);
    });
  } else if (kind === "spruce") {
    for (let y = topY; y >= h + 2; y--) {
      const rad = SPRUCE_RADII[topY - y];
      layer(y, rad, (lx, lz) => rad === 0 || Math.abs(lx) !== rad || Math.abs(lz) !== rad);
    }
  } else if (kind === "cherry") {
    CHERRY_RADII.forEach((rad, down) =>
      layer(topY + 1 - down, rad, (lx, lz) => Math.hypot(lx, lz) <= rad - 0.4 + hash(x + lx, z + lz, topY - down)));
    layer(topY - 3, 4, (lx, lz) => v.get(x + lx, topY - 2, z + lz) === leaves && hash(x + lx, z + lz, 14) < 0.18);
  } else {
    for (let y = topY - 3; y <= topY; y++) {
      const rad = y >= topY - 1 ? 1 : 2;
      layer(y, rad, (lx, lz) => Math.abs(lx) !== rad || Math.abs(lz) !== rad || (y !== topY && hash(x + lx, z + lz, y) >= 0.5));
    }
  }
  if (kind === "acacia") {
    const first = Math.floor(hash(x, z, 54) * 4);
    /** A branch leaving the trunk at `from`, one block out per block up, under a flat crown. */
    const branch = (side: number, from: number, steps: number, rad: number) => {
      const [dx, dz] = SHELF_SIDES[side];
      for (let i = 1; i <= steps; i++) v.set(x + dx * i, from + i - 1, z + dz * i, log);
      for (const [up, r] of [[0, rad], [1, rad - 1]]) {
        layer(from + steps - 1 + up, r + steps, (lx, lz) => {
          const [ax, az] = [Math.abs(lx - dx * steps), Math.abs(lz - dz * steps)];
          return ax <= r && az <= r && ax + az < 2 * r;
        });
      }
    };
    for (let y = h; y < topY - 2; y++) v.set(x, y, z, log);
    branch(first, topY - 2, 2, 3);
    if (hash(x, z, 55) < 0.5) branch((first + 2) % 4, topY - 3, 1, 2);
    return;
  }
  const trunk = TREES[kind].wide ? 2 : 1;
  let base = h;
  if (kind === "mangrove") {
    base = h + 2;
    for (const [dx, dz] of SHELF_SIDES) {
      // One prop root per side: out of the trunk, down a step, then straight into the ground.
      for (const [out, y] of [[1, h + 2], [2, h + 1]]) root(v, x + dx * out, y, z + dz * out);
      for (let y = h; y > 0 && root(v, x + dx * 2, y, z + dz * 2); y--);
    }
  }
  for (let y = base; y < topY; y++) {
    for (let dz = 0; dz < trunk; dz++) for (let dx = 0; dx < trunk; dx++) v.set(x + dx, y, z + dz, log);
  }
};

/** PaleMossDecorator: strands of one to four blocks under some pale oak leaves, hung once every tree stands. */
const hangMoss = (v: Voxels) => {
  for (let y = 1; y < v.H; y++) {
    for (let z = 0; z < v.D; z++) {
      for (let x = 0; x < v.W; x++) {
        if (v.get(x, y, z) !== B.PALE_OAK_LEAVES || v.get(x, y - 1, z) !== B.AIR || hash(x, z, 100 + y) >= 0.12) continue;
        const length = 1 + Math.floor(hash(x, z, 200 + y) * 4);
        for (let d = 1; d <= length && v.get(x, y - d, z) === B.AIR; d++) {
          const last = d === length || v.get(x, y - d - 1, z) !== B.AIR;
          v.set(x, y - d, z, last ? B.HANGING_MOSS_TIP : B.HANGING_MOSS);
        }
      }
    }
  }
};

/** LeaveVineDecorator and TrunkVineDecorator: vines of one to four blocks on the open sides of leaves and jungle logs. */
const hangVines = (v: Voxels, chance: number) => {
  for (let y = 1; y < v.H; y++) {
    for (let z = 0; z < v.D; z++) {
      for (let x = 0; x < v.W; x++) {
        const id = v.get(x, y, z);
        if (!Voxels.leaves(id) && id !== B.JUNGLE_LOG) continue;
        SHELF_SIDES.forEach(([dx, dz], side) => {
          const [vx, vz] = [x + dx, z + dz];
          if (hash(vx, vz, 300 + y) >= chance || v.get(vx, y, vz) !== B.AIR) return;
          // The vine's support lies opposite to the side it grew on.
          const vine = B.VINE0 + ((side + 2) % 4);
          const length = 1 + Math.floor(hash(vx, vz, 400 + y) * 4);
          for (let d = 0; d < length && v.get(vx, y - d, vz) === B.AIR; d++) v.set(vx, y - d, vz, vine);
        });
      }
    }
  }
};

/* ---------- terrain ---------- */

/** Snow keeps this far from the island's centre (camp.nbt's cushions reach 5.8), and over the next CAMP_FADE blocks creeps in. */
const CAMP_CLEAR = 6.2;
const CAMP_FADE = 2.5;

export interface TerrainOptions {
  /** The island's footprint in grid cells (x1/z1 exclusive); it is left as it is. */
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  /** Grid y of the island's ground surface, and of the first layer above sea level. */
  groundY: number;
  seaY: number;
  /** Horizontal direction from the island towards the camera; no trees grow close by on that side. */
  flatDir: [number, number];
  /** Decides the trees, the plants and whether snow lies. */
  biome: CampBiomeId;
  /** Whether the bushes are firefly bushes (in season) or plain ones. */
  fireflies: boolean;
  /** Generated shape of the whole grid (campWorldgen M values), indexed (y * D + z) * W + x; reshaped in place around the island. */
  terrain: Uint8Array;
}

/**
 * Paints the generated shape around the island (sand shores, grass over dirt) and adds the biome's trees, plants and
 * snow.
 * shortcut: hand-made trees and plants instead of vanilla features, and water does not freeze.
 */
export const generateTerrain = (v: Voxels, o: TerrainOptions): void => {
  const biome: CampBiome = CAMP_BIOMES[o.biome];
  const snowy = isSnowy(biome);
  const sandy = biome.sand && SANDY[biome.sand];
  const surface = sandy ? sandy.top : snowy ? B.SNOWY_GRASS : biome.podzol ? B.PODZOL : biome.paleMoss ? B.PALE_MOSS : biome.mud ? B.MUD : B.GRASS;
  const subsoil = sandy ? sandy.under : biome.mud ? B.MUD : B.DIRT;
  const band = (y: number) => B.TERRACOTTA0 + BANDS[y % BANDS.length];
  /** One roll per ragged-edged `size`-block patch. */
  const patch = (x: number, z: number, size: number, salt: number) =>
    hash(Math.floor((x + Math.floor(hash(x, z, salt + 1) * 3)) / size), Math.floor((z + Math.floor(hash(x, z, salt + 2) * 3)) / size), salt);
  /** Ground that trees and plants grow on. */
  const soil = (id: number) =>
    id === B.GRASS || id === B.PODZOL || id === B.PALE_MOSS || id === B.MUD || (biome.sand === "sand" && id === B.SAND) ||
    (biome.sand === "red_sand" && (id === B.RED_SAND || id === B.COARSE_DIRT || (id >= B.TERRACOTTA0 && id < B.TERRACOTTA0 + TERRACOTTAS.length)));
  const cx = (o.x0 + o.x1) / 2;
  const cz = (o.z0 + o.z1) / 2;
  /** The middle of the camp (fire, path, cushions) stays bare; its edge is ragged so the surroundings creep in, not stop at a line. */
  const campClear = (x: number, z: number) => Math.hypot(x + 0.5 - cx, z + 0.5 - cz) <= CAMP_CLEAR + CAMP_FADE * hash(x, z, 7);
  /** Old growth and pale garden ground is mostly podzol or pale moss, with ragged patches of grass between. */
  const patchedTop = (x: number, z: number) => {
    const px4 = (x + Math.floor(hash(x, z, 29) * 4)) >> 2;
    const pz4 = (z + Math.floor(hash(x, z, 30) * 4)) >> 2;
    const patched = biome.podzol ? B.PODZOL : biome.paleMoss ? B.PALE_MOSS : B.GRASS;
    return hash(px4, pz4, 25) < 0.7 ? patched : B.GRASS;
  };
  const heights = new Int16Array(v.W * v.D);
  const flatness = new Float32Array(v.W * v.D);
  for (let z = 0; z < v.D; z++) {
    for (let x = 0; x < v.W; x++) {
      const px = x + 0.5;
      const pz = z + 0.5;
      const inIsland = px > o.x0 && px < o.x1 && pz > o.z0 && pz < o.z1;
      const col = z * v.W + x;
      if (inIsland) {
        // The island is terraced (its edges step down), so fill only its empty cells, up to the ground level.
        for (let y = 0; y < o.groundY; y++) {
          if (v.get(x, y, z) === B.AIR) v.set(x, y, z, y === o.groundY - 1 ? surface : y >= o.groundY - 4 ? subsoil : B.STONE);
        }
        heights[col] = o.groundY;
        flatness[col] = 1;
        continue;
      }
      const dx = px - cx;
      const dz = pz - cz;
      const r = Math.hypot(dx, dz) || 1;
      const towardCamera = (dx * o.flatDir[0] + dz * o.flatDir[1]) / r;
      flatness[col] = smoothstep(0.1, 0.6, towardCamera) * (1 - smoothstep(30, 55, r));
      // Near the island the land is eased to its ground level, so the structure never ends in a cliff or a trench.
      const weight = smoothstep(2, 20, Math.hypot(Math.max(o.x0 - px, 0, px - o.x1), Math.max(o.z0 - pz, 0, pz - o.z1)));
      if (weight < 1) {
        let top = v.H;
        while (top > 0 && o.terrain[((top - 1) * v.D + z) * v.W + x] !== M.SOLID) top--;
        const target = Math.round(o.groundY + (top - o.groundY) * weight);
        for (let y = 0; y < v.H; y++) {
          const i = (y * v.D + z) * v.W + x;
          if (y < target) o.terrain[i] = M.SOLID;
          else if (o.terrain[i] === M.SOLID) o.terrain[i] = y < o.seaY ? M.FLUID : M.AIR;
          else if (y >= o.groundY) o.terrain[i] = M.AIR;
        }
      }
      // Top down: the first solid block is the surface; anything below an overhang stays stone.
      let h = 0;
      for (let y = v.H - 1; y >= 0; y--) {
        const cell = o.terrain[(y * v.D + z) * v.W + x];
        if (cell === M.FLUID) v.set(x, y, z, B.WATER);
        if (cell !== M.SOLID) continue;
        if (h === 0) h = y + 1;
        const depth = h - 1 - y;
        const top = patchedTop(x, z);
        const beach = !biome.marsh && !biome.sand && h <= o.seaY + 1;
        const ground = biome.mud ? B.MUD : depth === 0 && v.get(x, y + 1, z) !== B.WATER ? top : B.DIRT;
        let block: number = beach ? (depth < 3 ? B.SAND : B.STONE) : depth > 3 ? B.STONE : ground;
        if (biome.sand === "sand") block = depth < 3 ? B.SAND : depth < 8 ? B.SANDSTONE : B.STONE;
        else if (biome.sand === "red_sand") {
          // Red sand lies on the low ground; higher up and below the surface the terracotta shows.
          block = depth > 15 ? B.STONE : depth === 0 && h <= o.groundY + 1 ? B.RED_SAND : band(y);
          if (biome.wooded && depth === 0 && patch(x, z, 14, 56) < 0.55) block = hash(x, z, 59) < 0.35 ? B.COARSE_DIRT : B.GRASS;
        }
        v.set(x, y, z, block);
      }
      heights[col] = h;
    }
  }

  // The island's podzol or pale moss ground gets the same grass patches as the land around it, outside the bare middle.
  if (biome.podzol || biome.paleMoss) {
    const ground = biome.podzol ? B.PODZOL : B.PALE_MOSS;
    for (let z = o.z0; z < o.z1; z++) {
      for (let x = o.x0; x < o.x1; x++) {
        if (v.get(x, o.groundY - 1, z) === ground && !campClear(x, z)) v.set(x, o.groundY - 1, z, patchedTop(x, z));
      }
    }
  }

  if (biome.spires) {
    // One pillar at most per 8-block cell, none near the camp or between it and the camera.
    for (let cz8 = 0; cz8 + 8 <= v.D; cz8 += 8) {
      for (let cx8 = 0; cx8 + 8 <= v.W; cx8 += 8) {
        if (hash(cx8, cz8, 60) >= 0.22) continue;
        const px = cx8 + 2 + Math.floor(hash(cx8, cz8, 61) * 4);
        const pz = cz8 + 2 + Math.floor(hash(cx8, cz8, 62) * 4);
        const away = Math.hypot(Math.max(o.x0 - px, 0, px - o.x1), Math.max(o.z0 - pz, 0, pz - o.z1));
        if (away < 12 || flatness[pz * v.W + px] > 0.3) continue;
        const tall = 6 + Math.floor(hash(cx8, cz8, 63) * 9);
        for (let dz = -2; dz <= 2; dz++) {
          for (let dx = -2; dx <= 2; dx++) {
            const col = (pz + dz) * v.W + px + dx;
            const top = Math.min(v.H - 1, heights[px + pz * v.W] + Math.round(tall * (1 - Math.hypot(dx, dz) / 2.5)));
            for (let y = heights[col]; y < top; y++) v.set(px + dx, y, pz + dz, band(y));
            heights[col] = Math.max(heights[col], top);
          }
        }
      }
    }
  }

  const { kinds, chance } = biome.tree;
  for (let z = 3; z < v.D - 3; z++) {
    for (let x = 3; x < v.W - 3; x++) {
      const col = z * v.W + x;
      const h = heights[col];
      if (flatness[col] > 0.3 || kinds.length === 0) continue;
      const ex = Math.max(o.x0 - x, 0, x - o.x1);
      const ez = Math.max(o.z0 - z, 0, z - o.z1);
      if (Math.hypot(ex, ez) < 8 || hash(x, z, 1) > chance) continue;
      const kind = kinds[Math.floor(hash(x, z, 15) * kinds.length)];
      const below = v.get(x, h - 1, z);
      const flooded = v.get(x, h, z) === B.WATER;
      // Dry soil, or for wading trees also the floor under at most two blocks of water.
      const rooted = flooded
        ? TREES[kind].wades && (below === B.DIRT || below === B.MUD) && v.get(x, h + 2, z) !== B.WATER
        : biome.sand ? below === B.GRASS || below === B.COARSE_DIRT : soil(below);
      if (!rooted) continue;
      const [min, spread] = TREES[kind].height;
      const height = min + Math.floor(hash(x, z, 2) * spread);
      if (h + height + 1 >= v.H) continue;
      if (TREES[kind].wide && [col + 1, col + v.W, col + v.W + 1].some((c) => heights[c] !== h)) continue;
      plantTree(v, kind, x, h, z, height);
    }
  }
  if (biome.paleMoss) hangMoss(v);
  if (biome.vines) hangVines(v, biome.vines);

  // Plants on the open grass blocks off the island: bushes (firefly bushes in season) along the shores and a few in the
  // open, then the biome's berry bushes, ferns, flowers and short grass.
  // The beach sits lower than the grass, so look at each neighbour's own surface block.
  const shore = (x: number, z: number) =>
    [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => {
      const n = v.get(x + dx, v.top(x + dx, z + dz) - 1, z + dz);
      return n === B.SAND || n === B.WATER;
    });
  const pick = <T>(list: readonly T[], roll: number): T => list[Math.floor(roll * list.length)];
  for (let z = 0; z < v.D; z++) {
    for (let x = 0; x < v.W; x++) {
      // On the island only the bare middle is skipped; plants creep in beyond its ragged edge (path, cushions and logs stay: not soil / not air).
      if (x >= o.x0 && x < o.x1 && z >= o.z0 && z < o.z1 && campClear(x, z)) continue;
      const h = heights[z * v.W + x];
      if (!soil(v.get(x, h - 1, z)) || v.get(x, h, z) !== B.AIR) continue;
      const plants: CampBiome["plants"] = biome.plants;
      const { bush, berryBush, fern, shortGrass, flowers, tall, carpet, mushroom, redShrub, mossCarpet, eyeblossom } = plants;
      const { blueOrchid, bamboo, melon, cactus, deadBush, dryGrass } = plants;
      const col = z * v.W + x;
      // Bamboo is tall: like the trees it keeps off the camp and the camera's side.
      const open = flatness[col] <= 0.3 && Math.hypot(Math.max(o.x0 - x, 0, x - o.x1), Math.max(o.z0 - z, 0, z - o.z1)) >= 8;
      const ground = v.get(x, h - 1, z);
      if (cactus && open && (ground === B.SAND || ground === B.RED_SAND) && hash(x, z, 64) < cactus) {
        const height = 1 + Math.floor(hash(x, z, 65) * 3);
        // A cactus breaks next to any block.
        const free = (y: number) => SHELF_SIDES.every(([dx, dz]) => v.get(x + dx, y, z + dz) === B.AIR);
        for (let d = 0; d < height && v.get(x, h + d, z) === B.AIR && free(h + d); d++) v.set(x, h + d, z, B.CACTUS);
      } else if (deadBush && hash(x, z, 66) < deadBush) v.set(x, h, z, B.DEAD_BUSH);
      else if (dryGrass && hash(x, z, 67) < dryGrass) v.set(x, h, z, hash(x, z, 68) < 0.5 ? B.SHORT_DRY_GRASS : B.TALL_DRY_GRASS);
      else if (bamboo && open && patch(x, z, 7, 40) < 0.12 && hash(x, z, 43) < bamboo) {
        const height = 5 + Math.floor(hash(x, z, 44) * 8);
        for (let d = 0; d < height && v.get(x, h + d, z) === B.AIR; d++) {
          v.set(x, h + d, z, d === height - 1 ? B.BAMBOO_LARGE : d === height - 2 ? B.BAMBOO_SMALL : B.BAMBOO);
        }
      } else if (melon && patch(x, z, 6, 45) < 0.03 && hash(x, z, 48) < melon) v.set(x, h, z, B.MELON);
      else if (blueOrchid && patch(x, z, 6, 49) < 0.12 && hash(x, z, 52) < blueOrchid) v.set(x, h, z, B.BLUE_ORCHID);
      else if (bush && hash(x, z, 4) < (shore(x, z) ? 0.14 : bush === "shore" ? 0 : 0.004)) v.set(x, h, z, o.fireflies ? B.FIREFLY_BUSH : B.BUSH);
      else if (hash(x, z, 5) < berryBush) v.set(x, h, z, B.BERRY_BUSH);
      else if (hash(x, z, 6) < fern) v.set(x, h, z, B.FERN);
      else if (mushroom && hash(x, z, 26) < mushroom) v.set(x, h, z, hash(x, z, 27) < 0.6 ? B.BROWN_MUSHROOM : B.RED_MUSHROOM);
      else if (redShrub && hash(x, z, 28) < redShrub) v.set(x, h, z, B.RED_SHRUB);
      else if (eyeblossom && patch(x, z, 6, 33) < 0.12 && hash(x, z, 36) < eyeblossom) v.set(x, h, z, B.EYEBLOSSOM);
      else if (mossCarpet && hash(x, z, 37) < mossCarpet) v.set(x, h, z, B.MOSS_CARPET);
      else if (flowers && hash(x, z, 8) < flowers.chance) v.set(x, h, z, B.FLOWER0 + FLOWERS.indexOf(pick(flowers.kinds, patch(x, z, 6, 16))));
      else if (tall && hash(x, z, 9) < tall.chance && v.get(x, h + 1, z) === B.AIR) {
        const lower = B.TALL0 + 2 * TALL_PLANTS.indexOf(pick(tall.kinds, patch(x, z, 5, 19)));
        v.set(x, h, z, lower);
        v.set(x, h + 1, z, lower + 1);
      } else if (carpet && patch(x, z, 5, 22) < 0.35 && hash(x, z, 10) < carpet.chance) v.set(x, h, z, B.CARPET0 + CARPETS.indexOf(carpet.kind));
      else if (hash(x, z, 3) < shortGrass) v.set(x, h, z, B.SHORT_GRASS);
    }
  }

  const { lilyPad }: CampBiome["plants"] = biome.plants;
  if (lilyPad) {
    for (let z = 0; z < v.D; z++) {
      for (let x = 0; x < v.W; x++) {
        if (v.get(x, o.seaY - 1, z) === B.WATER && v.get(x, o.seaY, z) === B.AIR && hash(x, z, 53) < lilyPad) v.set(x, o.seaY, z, B.LILY_PAD);
      }
    }
  }

  if (!snowy) return;
  // freeze_top_layer: one snow layer on whatever is topmost (leaves included). The middle of the camp (fire, path and
  // cushions, within 6 blocks) stays clear, with a ragged edge fading into the snow.
  for (let z = 0; z < v.D; z++) {
    for (let x = 0; x < v.W; x++) {
      const inIsland = x >= o.x0 && x < o.x1 && z >= o.z0 && z < o.z1;
      if (inIsland && campClear(x, z)) continue;
      const y = v.top(x, z);
      const below = v.get(x, y - 1, z);
      if (y === 0 || below === B.WATER || v.get(x, y, z) !== B.AIR) continue;
      v.set(x, y, z, B.SNOW);
      if (below === B.GRASS) v.set(x, y - 1, z, B.SNOWY_GRASS);
    }
  }
};

/** Fills the grid around the blocks already in it, then lights it. */
export const buildTerrain = (v: Voxels, o: TerrainOptions): void => {
  generateTerrain(v, o);
  const lightSources: Array<[number, number, number, number]> = [];
  for (let y = 0; y < v.H; y++) {
    for (let z = 0; z < v.D; z++) {
      for (let x = 0; x < v.W; x++) {
        const id = v.get(x, y, z);
        if (id === B.CAMPFIRE) lightSources.push([x, y, z, 15]);
        else if (id === B.FIREFLY_BUSH) lightSources.push([x, y, z, 2]);
      }
    }
  }
  v.computeLight(lightSources);
};

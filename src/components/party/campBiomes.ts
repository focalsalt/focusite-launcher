/** Per-biome looks (26.4 worldgen/biome; grass colours as sampled from colormap/grass.png). */
import type { CampCategory } from "./campSeason.ts";
import type { Weather } from "./weather.ts";

export type TreeKind = "birch" | "oak" | "spruce" | "cherry" | "dark_oak" | "pine" | "orange_poplar" | "red_poplar" | "yellow_poplar" | "pale_oak"
  | "jungle" | "jungle_bush" | "mega_jungle" | "swamp_oak" | "mangrove" | "acacia";

export interface CampBiome {
  grass: number;
  water: number;
  /** visual/sky_color */
  sky: number;
  /** visual/fog_color, where the biome overrides the overworld's. */
  fog?: number;
  temperature: number;
  /** has_precipitation */
  precipitation: boolean;
  /** Oak and dark oak leaf colour, where they grow. */
  foliage?: number;
  /** Leaf litter colour, where it lies. */
  dryFoliage?: number;
  /** Old growth taiga ground: podzol, and a coarse dirt path through the camp. */
  podzol?: boolean;
  /** Pale moss in patches over the grass, and under the whole camp. */
  paleMoss?: boolean;
  /** Low wet land: grass or mud down to the waterline instead of sand beaches. */
  marsh?: boolean;
  /** Mud ground, and packed mud for the camp's path. */
  mud?: boolean;
  /** Dry land of sand (desert) or red sand over terracotta (badlands), also under the whole camp. */
  sand?: "sand" | "red_sand";
  /** Badlands with patches of grass and coarse dirt where oaks grow. */
  wooded?: boolean;
  /** Eroded badlands: terracotta pillars. */
  spires?: boolean;
  /** Chance of a vine on each open side of a leaf or jungle log. */
  vines?: number;
  /** The trees growing here (equally likely), and the chance of one per suitable column. */
  tree: { kinds: readonly TreeKind[]; chance: number };
  plants: Plants;
}

/** Chance per open column of each plant; `bush` lines the shores with bushes (fireflies in season) and strews a few
 * in the open, unless it is "shore". */
export interface Plants {
  bush: boolean | "shore";
  shortGrass: number;
  fern: number;
  berryBush: number;
  /** One-block flowers, one kind per patch. */
  flowers?: { chance: number; kinds: readonly FlowerName[] };
  /** Two-block plants. */
  tall?: { chance: number; kinds: readonly TallPlantName[] };
  /** Ground-hugging flowers or leaf litter in patches; `chance` applies inside a patch. */
  carpet?: { kind: CarpetName; chance: number };
  /** Brown and red mushrooms. */
  mushroom?: number;
  redShrub?: number;
  mossCarpet?: number;
  /** Chance inside an eyeblossom patch. */
  eyeblossom?: number;
  /** Chance on open water. */
  lilyPad?: number;
  blueOrchid?: number;
  /** Chance inside a bamboo or melon patch. */
  bamboo?: number;
  melon?: number;
  cactus?: number;
  deadBush?: number;
  /** Short and tall dry grass, equally likely. */
  dryGrass?: number;
}

/** Vanilla block names, also the texture names. */
export const FLOWERS = [
  "dandelion", "poppy", "allium", "azure_bluet", "red_tulip", "orange_tulip", "white_tulip", "pink_tulip", "oxeye_daisy",
  "cornflower", "lily_of_the_valley",
] as const;
export const TALL_PLANTS = ["tall_grass", "lilac", "rose_bush", "peony", "sunflower", "large_fern"] as const;
export const CARPETS = ["pink_petals", "wildflowers", "leaf_litter"] as const;
export type FlowerName = (typeof FLOWERS)[number];
export type TallPlantName = (typeof TALL_PLANTS)[number];
export type CarpetName = (typeof CARPETS)[number];

const MEADOW = { bush: true, shortGrass: 0.15, fern: 0, berryBush: 0 };
const BIRCH = { kinds: ["birch"], chance: 0.03 } as const;
const SPARSE_OAK = { kinds: ["oak"], chance: 0.0015 } as const;
const PLAINS_FLOWERS = [
  "dandelion", "poppy", "azure_bluet", "oxeye_daisy", "cornflower", "red_tulip", "orange_tulip", "white_tulip", "pink_tulip",
] as const;

const NO_TREES = { kinds: [], chance: 0 } as const;
const BADLANDS = {
  grass: 0x90814d, water: 0x3f76e4, sky: 0x6eb1ff, temperature: 2, precipitation: false, foliage: 0x9e814d, sand: "red_sand",
} as const;
const BADLANDS_PLANTS = { bush: "shore", shortGrass: 0, fern: 0, berryBush: 0, deadBush: 0.012, dryGrass: 0.008, cactus: 0.003 } as const;
const SAVANNA = {
  grass: 0xbfb755, water: 0x3f76e4, sky: 0x6eb1ff, temperature: 2, precipitation: false, foliage: 0xaea42a,
  // Weighted like trees_savanna.
  tree: { kinds: ["acacia", "acacia", "acacia", "acacia", "oak"], chance: 0.008 },
  plants: {
    bush: "shore", shortGrass: 0.3, fern: 0, berryBush: 0, flowers: { chance: 0.008, kinds: ["dandelion", "poppy"] },
    tall: { chance: 0.07, kinds: ["tall_grass"] },
  },
} as const;

export const CAMP_BIOMES = {
  plains: {
    grass: 0x91bd59, water: 0x3f76e4, sky: 0x78a7ff, temperature: 0.8, precipitation: true, foliage: 0x77ab2f,
    tree: SPARSE_OAK, plants: { ...MEADOW, flowers: { chance: 0.015, kinds: PLAINS_FLOWERS }, tall: { chance: 0.015, kinds: ["tall_grass"] } },
  },
  sunflower_plains: {
    grass: 0x91bd59, water: 0x3f76e4, sky: 0x78a7ff, temperature: 0.8, precipitation: true, foliage: 0x77ab2f,
    tree: SPARSE_OAK,
    plants: {
      ...MEADOW,
      flowers: { chance: 0.015, kinds: PLAINS_FLOWERS },
      tall: { chance: 0.07, kinds: ["sunflower", "sunflower", "sunflower", "tall_grass"] },
    },
  },
  forest: {
    grass: 0x79c05a, water: 0x3f76e4, sky: 0x79a6ff, temperature: 0.7, precipitation: true, foliage: 0x59ae30,
    tree: { kinds: ["oak", "birch"], chance: 0.03 },
    plants: {
      ...MEADOW,
      shortGrass: 0.08,
      flowers: { chance: 0.012, kinds: ["dandelion", "poppy", "lily_of_the_valley"] },
      tall: { chance: 0.012, kinds: ["lilac", "rose_bush", "peony"] },
    },
  },
  birch_forest: {
    grass: 0x88bb67, water: 0x3f76e4, sky: 0x7aa5ff, temperature: 0.6, precipitation: true,
    tree: BIRCH, plants: { ...MEADOW, carpet: { kind: "wildflowers", chance: 0.3 } },
  },
  cherry_grove: {
    grass: 0xb6db61, water: 0x5db7ef, sky: 0x7ba4ff, temperature: 0.5, precipitation: true,
    tree: { kinds: ["cherry"], chance: 0.012 },
    plants: { ...MEADOW, shortGrass: 0.12, tall: { chance: 0.04, kinds: ["tall_grass"] }, carpet: { kind: "pink_petals", chance: 0.55 } },
  },
  flower_forest: {
    grass: 0x79c05a, water: 0x3f76e4, sky: 0x79a6ff, temperature: 0.7, precipitation: true, foliage: 0x59ae30,
    tree: { kinds: ["oak", "birch"], chance: 0.03 },
    plants: { ...MEADOW, shortGrass: 0.08, flowers: { chance: 0.16, kinds: FLOWERS }, tall: { chance: 0.025, kinds: ["lilac", "rose_bush", "peony"] } },
  },
  meadow: {
    grass: 0x83bb6d, water: 0x0e4ecf, sky: 0x7ba4ff, temperature: 0.5, precipitation: true, foliage: 0x63a948,
    tree: { kinds: ["oak", "birch"], chance: 0.0015 },
    plants: {
      ...MEADOW,
      shortGrass: 0.2,
      flowers: { chance: 0.05, kinds: ["allium", "poppy", "azure_bluet", "dandelion", "cornflower", "oxeye_daisy"] },
      tall: { chance: 0.08, kinds: ["tall_grass"] },
      carpet: { kind: "wildflowers", chance: 0.35 },
    },
  },
  taiga: {
    grass: 0x86b783, water: 0x3f76e4, sky: 0x7da3ff, temperature: 0.25, precipitation: true,
    tree: { kinds: ["spruce"], chance: 0.04 }, plants: { bush: true, shortGrass: 0.05, fern: 0.12, berryBush: 0.012 },
  },
  snowy_taiga: {
    grass: 0x80b497, water: 0x3d57d6, sky: 0x839eff, temperature: -0.5, precipitation: true,
    tree: { kinds: ["spruce"], chance: 0.035 }, plants: { bush: false, shortGrass: 0, fern: 0.06, berryBush: 0 },
  },
  snowy_plains: {
    grass: 0x80b497, water: 0x3f76e4, sky: 0x7fa1ff, temperature: 0, precipitation: true,
    tree: { kinds: ["spruce"], chance: 0.0015 }, plants: { bush: false, shortGrass: 0, fern: 0, berryBush: 0 },
  },
  dappled_forest: {
    grass: 0xdf6827, water: 0x375154, sky: 0x7ca3ff, temperature: 0.6, precipitation: true, foliage: 0xe68e30, dryFoliage: 0x8c3a04,
    // Weighted like trees_dappled_forest.
    tree: {
      kinds: [
        "red_poplar", "red_poplar", "red_poplar", "red_poplar", "orange_poplar", "orange_poplar", "orange_poplar", "orange_poplar",
        "orange_poplar", "yellow_poplar", "yellow_poplar", "spruce",
      ],
      chance: 0.025,
    },
    plants: { ...MEADOW, shortGrass: 0.1, redShrub: 0.02, mushroom: 0.012, carpet: { kind: "leaf_litter", chance: 0.5 } },
  },
  dark_forest: {
    grass: 0x507a32, water: 0x3f76e4, sky: 0x79a6ff, temperature: 0.7, precipitation: true, foliage: 0x59ae30, dryFoliage: 0x7b5334,
    tree: { kinds: ["dark_oak", "dark_oak", "dark_oak", "dark_oak", "dark_oak", "dark_oak", "birch", "oak"], chance: 0.05 },
    plants: { ...MEADOW, shortGrass: 0.06, mushroom: 0.015, carpet: { kind: "leaf_litter", chance: 0.5 } },
  },
  old_growth_pine_taiga: {
    grass: 0x86b87f, water: 0x3f76e4, sky: 0x7ca3ff, temperature: 0.3, precipitation: true, podzol: true,
    tree: { kinds: ["pine", "pine", "pine", "spruce"], chance: 0.02 },
    plants: {
      bush: true, shortGrass: 0.03, fern: 0.1, berryBush: 0.01, mushroom: 0.02, tall: { chance: 0.04, kinds: ["large_fern"] },
    },
  },
  pale_garden: {
    grass: 0x778272, water: 0x76889d, sky: 0xb9b9b9, fog: 0x817770, temperature: 0.7, precipitation: true, paleMoss: true,
    tree: { kinds: ["pale_oak"], chance: 0.04 },
    plants: { ...MEADOW, shortGrass: 0.07, mossCarpet: 0.07, eyeblossom: 0.2, tall: { chance: 0.015, kinds: ["tall_grass"] } },
  },
  jungle: {
    grass: 0x59c93c, water: 0x3f76e4, sky: 0x77a8ff, temperature: 0.95, precipitation: true, foliage: 0x30bb0b, vines: 0.15,
    // Weighted like trees_jungle.
    tree: {
      kinds: [
        "oak", "oak", "jungle_bush", "jungle_bush", "jungle_bush", "jungle_bush", "jungle_bush", "jungle_bush", "jungle_bush",
        "jungle_bush", "jungle_bush", "mega_jungle", "mega_jungle", "mega_jungle", "jungle", "jungle", "jungle", "jungle",
        "jungle", "jungle",
      ],
      chance: 0.06,
    },
    plants: {
      ...MEADOW, shortGrass: 0.25, fern: 0.08, flowers: { chance: 0.012, kinds: ["dandelion", "poppy"] },
      tall: { chance: 0.04, kinds: ["tall_grass", "large_fern"] }, bamboo: 0.3, melon: 0.2,
    },
  },
  swamp: {
    grass: 0x6a7039, water: 0x617b64, sky: 0x78a7ff, temperature: 0.8, precipitation: true, foliage: 0x6a7039, marsh: true,
    vines: 0.2,
    tree: { kinds: ["swamp_oak"], chance: 0.012 },
    plants: { ...MEADOW, shortGrass: 0.12, mushroom: 0.02, blueOrchid: 0.15, lilyPad: 0.08 },
  },
  mangrove_swamp: {
    grass: 0x6a7039, water: 0x3a7a6a, sky: 0x78a7ff, temperature: 0.8, precipitation: true, foliage: 0x8db127, marsh: true,
    mud: true, vines: 0.1,
    tree: { kinds: ["mangrove"], chance: 0.025 },
    plants: { ...MEADOW, shortGrass: 0.05, lilyPad: 0.08 },
  },
  desert: {
    grass: 0xbfb755, water: 0x3f76e4, sky: 0x6eb1ff, temperature: 2, precipitation: false, sand: "sand",
    tree: NO_TREES, plants: { bush: false, shortGrass: 0, fern: 0, berryBush: 0, deadBush: 0.008, dryGrass: 0.015, cactus: 0.006 },
  },
  badlands: { ...BADLANDS, tree: NO_TREES, plants: BADLANDS_PLANTS },
  wooded_badlands: { ...BADLANDS, wooded: true, tree: { kinds: ["oak"], chance: 0.03 }, plants: BADLANDS_PLANTS },
  eroded_badlands: { ...BADLANDS, spires: true, tree: NO_TREES, plants: BADLANDS_PLANTS },
  savanna: SAVANNA,
  savanna_plateau: SAVANNA,
} as const satisfies Record<string, CampBiome>;

export type CampBiomeId = keyof typeof CAMP_BIOMES;

/** Cold enough that snow covers the ground. */
export const isSnowy = (biome: CampBiome): boolean => biome.temperature < 0.15;

const CATEGORY_BIOMES: Record<CampCategory, readonly CampBiomeId[]> = {
  spring: ["cherry_grove", "flower_forest", "meadow", "birch_forest"],
  summer: ["sunflower_plains", "plains", "forest"],
  autumn: ["dappled_forest", "dark_forest", "old_growth_pine_taiga"],
  // No grove: no flat enough spot was found on its mountains.
  winter: ["taiga", "snowy_taiga", "snowy_plains"],
  halloween: ["pale_garden"],
  equator: ["jungle", "swamp", "mangrove_swamp"],
  desert: ["desert", "badlands", "wooded_badlands", "eroded_badlands"],
  semiArid: ["savanna", "savanna_plateau"],
};

export const biomesFor = (category: CampCategory): readonly CampBiomeId[] => CATEGORY_BIOMES[category];

/** Vanilla precipitation: none in dry biomes, snow below temperature 0.15, rain otherwise. */
export const biomeWeather = (weather: Weather, biome: CampBiome): Weather => {
  if (weather === "clear") return weather;
  if (!biome.precipitation) return "clear";
  if (weather === "thunder") return weather;
  return isSnowy(biome) ? "snow" : "rain";
};

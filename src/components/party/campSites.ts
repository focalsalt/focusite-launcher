import type { CampBiomeId } from "./campBiomes.ts";

/** A spot of the vanilla overworld that suits the camp. */
export interface CampSite {
  seed: string;
  /** World block position of the island's north-west corner. */
  x: number;
  z: number;
  /** World y of the first air block above the ground there. */
  groundY: number;
  /** Biome at the island, which decides the camp's colours and weather. */
  biome: CampBiomeId;
}

/**
 * Spots with a flat dry footprint for the island, low land towards the camera and nothing taller than the camp's
 * height window within 112 blocks (scripts/find-camp-sites.mjs). Every biome needs two.
 */
export const CAMP_SITES: readonly CampSite[] = [
  { seed: "20261120", x: 1200, z: 2080, groundY: 71, biome: "plains" },
  { seed: "20261120", x: 1280, z: 2160, groundY: 68, biome: "plains" },
  { seed: "1", x: 880, z: 1840, groundY: 67, biome: "birch_forest" },
  { seed: "1", x: 320, z: 2480, groundY: 70, biome: "plains" },
  { seed: "7", x: -2400, z: 0, groundY: 72, biome: "plains" },
  { seed: "7", x: 80, z: -2720, groundY: 70, biome: "forest" },
  { seed: "424242", x: -720, z: -160, groundY: 68, biome: "birch_forest" },
  { seed: "424242", x: -640, z: 800, groundY: 72, biome: "forest" },
  { seed: "31337", x: -2880, z: 0, groundY: 70, biome: "taiga" },
  { seed: "20261120", x: -2800, z: 3360, groundY: 67, biome: "taiga" },
  { seed: "31337", x: 560, z: 1120, groundY: 70, biome: "snowy_taiga" },
  { seed: "20261120", x: 720, z: -2160, groundY: 71, biome: "snowy_taiga" },
  { seed: "31337", x: -1840, z: 240, groundY: 70, biome: "snowy_plains" },
  { seed: "20261120", x: -960, z: 2320, groundY: 68, biome: "snowy_plains" },
  { seed: "1", x: -1600, z: 4560, groundY: 120, biome: "cherry_grove" },
  { seed: "9", x: 853, z: 1707, groundY: 110, biome: "cherry_grove" },
  { seed: "1", x: -3040, z: 2880, groundY: 72, biome: "flower_forest" },
  { seed: "424242", x: 4480, z: -80, groundY: 71, biome: "flower_forest" },
  { seed: "1", x: 3520, z: 3840, groundY: 112, biome: "meadow" },
  { seed: "2026", x: 5360, z: -2880, groundY: 112, biome: "meadow" },
  { seed: "8675309", x: -3600, z: -2960, groundY: 72, biome: "sunflower_plains" },
  { seed: "2", x: 4560, z: 2880, groundY: 72, biome: "sunflower_plains" },
  { seed: "1", x: -640, z: -480, groundY: 70, biome: "dappled_forest" },
  { seed: "10", x: -720, z: 4320, groundY: 70, biome: "dappled_forest" },
  { seed: "1", x: 1040, z: 1600, groundY: 72, biome: "dark_forest" },
  { seed: "7", x: -480, z: 5680, groundY: 71, biome: "dark_forest" },
  { seed: "5", x: 3040, z: 2800, groundY: 71, biome: "old_growth_pine_taiga" },
  { seed: "2", x: -5200, z: 3440, groundY: 69, biome: "old_growth_pine_taiga" },
  { seed: "20261120", x: 4000, z: -3947, groundY: 112, biome: "pale_garden" },
  { seed: "424242", x: -3973, z: -3947, groundY: 112, biome: "pale_garden" },
  { seed: "20261120", x: -5120, z: -2800, groundY: 78, biome: "jungle" },
  { seed: "2026", x: -1760, z: 3920, groundY: 79, biome: "jungle" },
  { seed: "1", x: 3520, z: 2320, groundY: 64, biome: "swamp" },
  { seed: "7", x: 1840, z: 2320, groundY: 63, biome: "swamp" },
  { seed: "2026", x: -1920, z: 1360, groundY: 64, biome: "mangrove_swamp" },
  { seed: "8675309", x: -880, z: 2480, groundY: 64, biome: "mangrove_swamp" },
  { seed: "20261120", x: 2640, z: 2160, groundY: 71, biome: "desert" },
  { seed: "2", x: 80, z: 4480, groundY: 68, biome: "desert" },
  { seed: "111", x: 1387, z: 2667, groundY: 69, biome: "badlands" },
  { seed: "20261120", x: 3520, z: 3653, groundY: 71, biome: "badlands" },
  { seed: "111", x: 693, z: 2720, groundY: 89, biome: "wooded_badlands" },
  { seed: "5", x: 1760, z: -2560, groundY: 104, biome: "wooded_badlands" },
  { seed: "20261120", x: 4320, z: 4720, groundY: 66, biome: "eroded_badlands" },
  { seed: "11", x: 4133, z: 560, groundY: 70, biome: "eroded_badlands" },
  { seed: "2026", x: -720, z: -2400, groundY: 72, biome: "savanna" },
  { seed: "7", x: -960, z: -960, groundY: 70, biome: "savanna" },
  { seed: "8675309", x: -1467, z: 640, groundY: 120, biome: "savanna_plateau" },
  { seed: "10", x: 5600, z: 5200, groundY: 111, biome: "savanna_plateau" },
];

const LAST_SITE_KEY = "focusite_camp_last_site_v1";
const siteKey = (s: CampSite) => `${s.seed}:${s.x}:${s.z}`;

/** A random site in one of `biomes`, other than the one picked last time. */
export const pickCampSite = (biomes: readonly CampBiomeId[], random: () => number = Math.random): CampSite => {
  let last: string | null = null;
  try {
    last = localStorage.getItem(LAST_SITE_KEY);
  } catch {
    // storage unavailable: any site will do
  }
  const others = CAMP_SITES.filter((s) => biomes.includes(s.biome) && siteKey(s) !== last);
  const site = others[Math.floor(random() * others.length)];
  try {
    localStorage.setItem(LAST_SITE_KEY, siteKey(site));
  } catch {
    // storage unavailable: the next start may repeat it
  }
  return site;
};

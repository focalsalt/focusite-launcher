import assert from "node:assert/strict";
import { test } from "node:test";
import { biomesFor, CAMP_BIOMES } from "./campBiomes.ts";
import { CAMP_SITES, pickCampSite } from "./campSites.ts";

test("a start picks a site of the season, never the previous one, and works without storage", () => {
  const store = new Map();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) },
  });
  for (const category of ["spring", "summer", "autumn", "winter", "halloween", "equator", "desert", "semiArid"]) {
    const biomes = biomesFor(category);
    for (const random of [() => 0, () => 0.999999]) {
      let last = pickCampSite(biomes, random);
      for (let i = 0; i < 20; i++) {
        const next = pickCampSite(biomes, random);
        assert.ok(biomes.includes(next.biome));
        assert.notEqual(next, last);
        last = next;
      }
    }
  }
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: undefined });
  assert.ok(CAMP_SITES.includes(pickCampSite(biomesFor("winter"))));
});

test("every biome has two sites", () => {
  for (const id of Object.keys(CAMP_BIOMES)) assert.ok(CAMP_SITES.filter((s) => s.biome === id).length >= 2, id);
});

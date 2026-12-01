import assert from "node:assert/strict";
import { test } from "node:test";
import { aridityOf, campCategory, isFireflySeason, lunarMonth, seasonOf } from "./campSeason.ts";
import { biomeWeather, CAMP_BIOMES } from "./campBiomes.ts";
import { pollDue, weatherFromCurrent } from "./weather.ts";

const on = (y, m, d) => new Date(y, m - 1, d, 12);

test("lunar months follow the Chinese calendar, shifted in the south", () => {
  assert.equal(lunarMonth(on(2026, 11, 28)), 10);
  assert.equal(lunarMonth(on(2027, 2, 7)), 1);
  assert.equal(lunarMonth(on(2025, 8, 1)), 6); // leap sixth month
  assert.equal(lunarMonth(on(2027, 2, 7), -33), 7);
});

test("a season's first month keeps the previous one while the weather does", () => {
  const tenth = on(2026, 11, 28);
  assert.equal(seasonOf(tenth), "winter");
  assert.equal(seasonOf(tenth, { meanTemp: 18 }), "autumn");
  assert.equal(seasonOf(tenth, { meanTemp: 17.9 }), "winter");
  assert.equal(seasonOf(on(2027, 2, 7), { meanTemp: 14 }), "winter");
  assert.equal(seasonOf(on(2027, 5, 10), { meanTemp: 23 }), "spring");
  assert.equal(seasonOf(on(2027, 8, 10), { meanTemp: 28 }), "summer");
  // Outside the first month the temperature changes nothing.
  assert.equal(seasonOf(on(2027, 1, 10), { meanTemp: 30 }), "winter");
});

test("holidays, dry land and the equator come before the seasons", () => {
  assert.equal(campCategory(on(2026, 10, 25), { aridity: "desert" }), "halloween");
  assert.equal(campCategory(on(2026, 10, 24), { aridity: "desert", lat: 0 }), "desert");
  assert.equal(campCategory(on(2026, 11, 1), { aridity: "semiArid" }), "semiArid");
  assert.equal(campCategory(on(2026, 11, 1), { aridity: "none", lat: -10 }), "equator");
  assert.equal(campCategory(on(2026, 11, 28), { lat: 25 }), "winter");
});

test("fireflies come out in lunar months 3 and 4", () => {
  assert.equal(isFireflySeason(on(2027, 4, 6)), false);
  assert.equal(isFireflySeason(on(2027, 4, 7)), true);
  assert.equal(isFireflySeason(on(2027, 6, 4)), true);
  assert.equal(isFireflySeason(on(2027, 6, 5)), false);
  assert.equal(isFireflySeason(on(2027, 4, 7), -33), false);
});

test("Köppen aridity from a year of days", () => {
  // 20 °C all year, rain spread evenly: the threshold is 20 * 20 + 140 = 540 mm.
  const year = (total) => Array.from({ length: 360 }, (_, i) => ({ month: Math.floor(i / 30) + 1, rain: total / 360, temp: 20 }));
  assert.equal(aridityOf(year(260), 25), "desert");
  assert.equal(aridityOf(year(500), 25), "semiArid");
  assert.equal(aridityOf(year(600), 25), "none");
  // All rain in the southern summer raises the threshold to 680 mm.
  const summerOnly = year(600).map((d) => ({ ...d, rain: d.month <= 3 || d.month >= 10 ? 600 / 180 : 0 }));
  assert.equal(aridityOf(summerOnly, -25), "semiArid");
});

test("the measured precipitation decides whether it rains", () => {
  assert.equal(weatherFromCurrent(61, 0), "clear");
  assert.equal(weatherFromCurrent(61, 0.2), "rain");
  assert.equal(weatherFromCurrent(73, 0.2), "snow");
  assert.equal(weatherFromCurrent(3, 0.1), "rain");
  assert.equal(weatherFromCurrent(95, 0), "thunder");
  assert.equal(weatherFromCurrent(61, undefined), "rain");
});

test("the weather is asked once per quarter hour and retried a minute after a failure", () => {
  const at = (m, s = 0) => Date.UTC(2026, 10, 28, 15, m, s);
  assert.equal(pollDue(at(2), 0, 0), true);
  assert.equal(pollDue(at(14, 59), at(2), at(2)), false);
  assert.equal(pollDue(at(15, 19), at(2), at(2)), false);
  assert.equal(pollDue(at(15, 20), at(2), at(2)), true);
  assert.equal(pollDue(at(16), at(2), at(15, 20)), false);
  assert.equal(pollDue(at(16, 20), at(2), at(15, 20)), true);
});

test("the biome decides whether precipitation falls as rain or snow", () => {
  assert.equal(biomeWeather("snow", CAMP_BIOMES.plains), "rain");
  assert.equal(biomeWeather("thunder", CAMP_BIOMES.forest), "thunder");
  assert.equal(biomeWeather("rain", { ...CAMP_BIOMES.plains, temperature: 0 }), "snow");
  assert.equal(biomeWeather("rain", { ...CAMP_BIOMES.plains, precipitation: false }), "clear");
});

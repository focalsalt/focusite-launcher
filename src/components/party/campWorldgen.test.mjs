import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { test } from "node:test";
import { chunkRows, M, placeSlab } from "./campMask.ts";
import { createRowGenerator } from "./campWorldgen.ts";

const data = JSON.parse(fs.readFileSync(new URL("../../assets/party/data/worldgen.json", import.meta.url), "utf8"));

// A window with land, water and caves. The generator matched vanilla 26.4-snapshot-8 around this spot, so a changed
// hash means the library, its patch or the data drifted.
test("the generated shape of a fixed region does not change", () => {
  const region = { seed: "7", origin: [72, 40, -2760], size: [32, 48, 24] };
  const mask = new Uint8Array(32 * 48 * 24);
  const generate = createRowGenerator(data, region);
  for (const row of chunkRows(region)) placeSlab(mask, region.size, generate(row));
  assert.deepEqual(new Set(mask), new Set([M.AIR, M.SOLID, M.FLUID]));
  assert.equal(createHash("sha1").update(mask).digest("hex"), "e4694215912e6b2a363884a538941503d81b7cf0");
});

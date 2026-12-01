// Builds src/assets/party/data/worldgen.json: the overworld noise data the camp terrain needs.
// 1. Extract the client jar:  tar -xf <version>.jar -C <dir> data/minecraft/worldgen
// 2. node scripts/extract-worldgen.mjs <dir> <version>
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const [dir, version] = process.argv.slice(2);
assert.ok(dir && version, "usage: node scripts/extract-worldgen.mjs <dir> <version>");
const root = path.join(dir, "data/minecraft/worldgen");

// deepslate 0.27.3 predates `upscale`; for linear interpolation it is its `interpolated`.
const shim = (_key, value) => {
  if (value?.type !== "minecraft:upscale") return value;
  const { x, y, z } = value;
  assert.ok([x, y, z].every((a) => a.mode === "interpolate_linear") && x.cell_size === z.cell_size, "unsupported upscale");
  return { type: "minecraft:interpolated", input: value.input, cell_size_xz: x.cell_size, cell_size_y: y.cell_size };
};
const read = (folder, id) =>
  JSON.parse(fs.readFileSync(path.join(root, folder, `${id.replace(/^minecraft:/, "")}.json`), "utf8"), shim);

const settings = read("noise_settings", "overworld");
const { noise_router, aquifers, sea_level, legacy_random_source, default_fluid, noise } = settings;
const data = {
  version,
  settings: { noise_router, aquifers, sea_level, legacy_random_source, default_fluid, noise },
  densityFunctions: {},
  noises: {},
};

// Follow every id the router and the aquifers refer to.
const exists = (folder, id) => fs.existsSync(path.join(root, folder, `${id.replace(/^minecraft:/, "")}.json`));
const visit = (value) => {
  if (typeof value === "string" && value.startsWith("minecraft:")) {
    for (const [folder, into] of [["density_function", data.densityFunctions], ["noise", data.noises]]) {
      if (!into[value] && exists(folder, value)) visit((into[value] = read(folder, value)));
    }
  } else if (value && typeof value === "object") Object.values(value).forEach(visit);
};
visit([noise_router, aquifers]);

const out = new URL("../src/assets/party/data/worldgen.json", import.meta.url);
fs.writeFileSync(out, JSON.stringify(data));
console.log(Object.keys(data.densityFunctions).length, "density functions,", Object.keys(data.noises).length, "noises,", fs.statSync(out).size, "bytes");

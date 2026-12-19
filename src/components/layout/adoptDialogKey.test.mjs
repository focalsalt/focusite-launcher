import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// No React test setup in this project: assert the source keeps the dialog keyed per adopted folder.
test("the adopt dialog is remounted per folder via key={adoptId}", () => {
  const src = readFileSync(new URL("./UnconfiguredFolders.tsx", import.meta.url), "utf8");
  const tag = src.match(/<CreateInstanceDialog[\s\S]*?\/>/)?.[0] ?? "";
  assert.match(tag, /key=\{adoptId\}/);
  assert.match(tag, /adoptFolder=\{adoptId\}/);
});

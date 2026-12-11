import test from "node:test";
import assert from "node:assert/strict";
import { pickToggleTargets, withEnabled } from "./instanceFileActions.ts";

const list = [
  { filename: "a.jar", enabled: true },
  { filename: "b.jar", enabled: false },
  { filename: "folder", enabled: true, isDirectory: true },
];

test("only entries that are not in the wanted state are picked", () => {
  assert.deepEqual(pickToggleTargets(list, ["a.jar", "b.jar"], false), ["a.jar"]);
  assert.deepEqual(pickToggleTargets(list, ["a.jar", "b.jar"], true), ["b.jar"]);
});

test("folder packs and unknown files are never picked", () => {
  assert.deepEqual(pickToggleTargets(list, ["folder", "missing.jar"], false), []);
});

test("withEnabled changes one entry and leaves the list untouched", () => {
  const next = withEnabled(list, "b.jar", true);
  assert.equal(next[1].enabled, true);
  assert.equal(list[1].enabled, false);
  assert.equal(next[0], list[0]);
});

import test from "node:test";
import assert from "node:assert/strict";
import { baseName, mergeModInfo } from "./modInfo.ts";

test("batches merge by name without .disabled and keep untouched entries", () => {
  const a = { filename: "a.jar", pending: true };
  const b = { filename: "b.jar.disabled" };
  const first = mergeModInfo(new Map(), [a, b]);
  const a2 = { filename: "a.jar.disabled", pending: false };
  const second = mergeModInfo(first, [a2]);
  assert.equal(second.get("a.jar"), a2);
  assert.equal(second.get("b.jar"), b);
  assert.equal(first.get("a.jar"), a);
  assert.equal(baseName("x.jar.disabled"), "x.jar");
});

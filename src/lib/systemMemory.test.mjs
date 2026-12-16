import test from "node:test";
import assert from "node:assert/strict";
import { ramLimit, ramTicks } from "./systemMemory.ts";

test("ramLimit leaves 2 GB to the system, in 512 MB steps, never below 1024", () => {
  assert.equal(ramLimit(16384), 14336);
  assert.equal(ramLimit(8000), 5632);
  assert.equal(ramLimit(2048), 1024);
});

test("ramTicks keeps only the marks below the top and ends with it", () => {
  assert.deepEqual(ramTicks(14336), [1024, 4096, 8192, 14336]);
  assert.deepEqual(ramTicks(5632), [1024, 4096, 5632]);
  assert.deepEqual(ramTicks(1024), [1024]);
});

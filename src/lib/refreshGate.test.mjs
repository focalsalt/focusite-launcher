import test from "node:test";
import assert from "node:assert/strict";
import { createRefreshGate, mergeChanged } from "./refreshGate.ts";

const tick = () => new Promise((r) => setTimeout(r, 0));

test("triggers during a run collapse into one more run", async () => {
  let runs = 0;
  let release;
  const trigger = createRefreshGate(async () => {
    runs++;
    await new Promise((r) => (release = r));
  });
  trigger();
  await tick();
  assert.equal(runs, 1);
  trigger();
  trigger();
  trigger();
  release();
  await tick();
  assert.equal(runs, 2, "three triggers while running give exactly one more run");
  release();
  await tick();
  trigger();
  await tick();
  assert.equal(runs, 3, "an idle gate runs again on the next trigger");
  release();
});

test("a failing run does not block later runs", async () => {
  let runs = 0;
  const original = console.error;
  console.error = () => {};
  try {
    const trigger = createRefreshGate(async () => {
      runs++;
      throw new Error("boom");
    });
    trigger();
    await tick();
    trigger();
    await tick();
    assert.equal(runs, 2);
  } finally {
    console.error = original;
  }
});

test("mergeChanged keeps the same object when nothing differs", () => {
  const prev = { a: [1], b: [{ n: 1 }] };
  assert.equal(mergeChanged(prev, { a: [1] }), prev);
  assert.equal(mergeChanged(prev, {}), prev);
});

test("mergeChanged replaces only the keys that differ", () => {
  const prev = { a: [1], b: [{ n: 1 }] };
  const next = mergeChanged(prev, { a: [1], b: [{ n: 2 }] });
  assert.notEqual(next, prev);
  assert.equal(next.a, prev.a, "an unchanged list keeps its identity");
  assert.deepEqual(next.b, [{ n: 2 }]);
});

import test from "node:test";
import assert from "node:assert/strict";
import { placeMenu } from "./menuPlacement.ts";

const view = { w: 800, h: 600 };
const menu = { w: 200, h: 150 };

test("opens below and to the right of the pointer when it fits", () => {
  assert.deepEqual(placeMenu({ x: 100, y: 100 }, menu, view), { left: 100, top: 100, originX: "left", originY: "top" });
});

test("flips to the left and up near the bottom-right corner", () => {
  assert.deepEqual(placeMenu({ x: 700, y: 550 }, menu, view), { left: 500, top: 400, originX: "right", originY: "bottom" });
});

test("flips on one axis only", () => {
  assert.deepEqual(placeMenu({ x: 700, y: 100 }, menu, view), { left: 500, top: 100, originX: "right", originY: "top" });
});

test("a click at the very edge keeps the menu inside the margin", () => {
  assert.deepEqual(placeMenu({ x: 0, y: 0 }, menu, view), { left: 8, top: 8, originX: "left", originY: "top" });
  assert.equal(placeMenu({ x: 800, y: 600 }, menu, view).left, 592);
});

test("a menu taller than the window is pinned to the top margin", () => {
  assert.equal(placeMenu({ x: 10, y: 300 }, { w: 100, h: 900 }, view).top, 8);
});

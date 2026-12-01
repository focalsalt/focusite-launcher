import test from "node:test";
import assert from "node:assert/strict";
import { BACKGROUND_FRAME_MS, campFrameInterval } from "./campThrottle.ts";

test("camp draws fully when focused, slowly in the background, not at all when unseen or beside a game", () => {
  const base = { hidden: false, focused: true, gameRunning: false };
  assert.equal(campFrameInterval(base), 0);
  assert.equal(campFrameInterval({ ...base, gameRunning: true }), 0);
  assert.equal(campFrameInterval({ ...base, focused: false }), BACKGROUND_FRAME_MS);
  assert.equal(campFrameInterval({ ...base, focused: false, gameRunning: true }), null);
  assert.equal(campFrameInterval({ ...base, hidden: true }), null);
});

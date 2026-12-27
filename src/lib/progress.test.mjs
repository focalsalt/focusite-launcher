import test from "node:test";
import assert from "node:assert/strict";
import { formatRemaining, formatSpeed, progressPercent, stageLabel } from "./progress.ts";

test("percent is clamped, and unknown totals are indeterminate", () => {
  assert.equal(progressPercent(1, 4), 25);
  assert.equal(progressPercent(5, 4), 100);
  assert.equal(progressPercent(-1, 4), 0);
  for (const [current, total] of [[0, 0], [1, 0], [1, -4], [1, NaN], [NaN, 4], [1, Infinity]]) {
    assert.equal(progressPercent(current, total), null, `${current}/${total}`);
  }
});

test("speed is hidden when there is none", () => {
  assert.equal(formatSpeed(1.5 * 1024 * 1024), "1.5 MB/s");
  for (const speed of [0, -1, NaN, Infinity]) assert.equal(formatSpeed(speed), null, String(speed));
});

test("remaining time exists only for byte steps with a speed", () => {
  assert.equal(formatRemaining(0, 650, 10, true), "1:05");
  assert.equal(formatRemaining(0, 36_610, 10, true), "1:01:01");
  assert.equal(formatRemaining(-5, 100, 10, true), "0:10");
  assert.equal(formatRemaining(0, 650, 10, false), null);
  assert.equal(formatRemaining(0, 650, 0, true), null);
  assert.equal(formatRemaining(0, 0, 10, true), null);
  assert.equal(formatRemaining(120, 100, 10, true), null);
});

test("a step without a stage name falls back to the backend message", () => {
  const names = { stepManifest: "m", stepClient: "c", stepLibraries: "l", stepAssets: "a", stepJava: "j", stepLoader: "d" };
  assert.equal(stageLabel("client_jar", names, "msg"), "c");
  assert.equal(stageLabel("done", names, "msg"), "msg");
  assert.equal(stageLabel("toString", names, "msg"), "msg");
});

test("recordInstall keeps each instance apart, drops errors and restarts after done", async () => {
  const { recordInstall } = await import("./progress.ts");
  const report = (instance_id, step) => ({ instance_id, step, message: "", current: 0, total: 0, percentage: 0, speed_bytes_per_sec: 0 });
  let s = {};
  for (const [id, step] of [["a", "manifest"], ["b", "libraries"], ["a", "java"], ["a", "manifest"]]) s = recordInstall(s, report(id, step));
  assert.deepEqual(s.a.seen, ["java", "manifest"]);
  assert.deepEqual(s.b.seen, ["libraries"]);
  s = recordInstall(s, report("a", "done"));
  assert.deepEqual(s.a.seen, ["java", "manifest"]);
  assert.deepEqual(recordInstall(s, report("a", "assets")).a.seen, ["assets"]);
  assert.deepEqual(Object.keys(recordInstall(s, report("b", "error"))), ["a"]);
});

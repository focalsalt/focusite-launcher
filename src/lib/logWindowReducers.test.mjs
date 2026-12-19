import test from "node:test";
import assert from "node:assert/strict";
import { diagnosisReducer, initialDiagnosis, initialProcess, processReducer } from "./logWindowReducers.ts";

test("an exit event keeps the exit code and drops the pid", () => {
  const running = processReducer(initialProcess, { type: "running", pid: 7 });
  const same = processReducer(running, { type: "statusEvent", event: { status: "running" } });
  assert.equal(same.activePid, 7);
  const crashed = processReducer(running, { type: "statusEvent", event: { status: "crashed", exit_code: 1, pid: 7 } });
  assert.deepEqual(crashed, { status: "crashed", activePid: null, exitCode: 1 });
  const next = processReducer(crashed, { type: "statusEvent", event: { status: "launching", exit_code: null } });
  assert.equal(next.exitCode, 1);
});

test("a new diagnosis shows the card again", () => {
  const dismissed = diagnosisReducer(initialDiagnosis, { type: "dismiss" });
  assert.equal(diagnosisReducer(dismissed, { type: "started" }).dismissed, false);
});

test("a stop without an exit code after running is a failed launch with exitCode null", () => {
  const running = processReducer(initialProcess, { type: "running", pid: 7 });
  const stopped = processReducer(running, { type: "statusEvent", event: { status: "stopped" } });
  assert.equal(stopped.exitCode, null);
  assert.equal(stopped.status, "stopped");
  // A previous crash code must not leak into the failed launch.
  const crashed = processReducer(running, { type: "statusEvent", event: { status: "crashed", exit_code: 1, pid: 7 } });
  const relaunch = processReducer(crashed, { type: "statusEvent", event: { status: "launching" } });
  assert.equal(relaunch.exitCode, 1);
  assert.equal(processReducer(relaunch, { type: "statusEvent", event: { status: "stopped" } }).exitCode, null);
});

test("a stop with exit code 0 keeps 0", () => {
  const running = processReducer(initialProcess, { type: "running", pid: 7 });
  const stopped = processReducer(running, { type: "statusEvent", event: { status: "stopped", exit_code: 0, pid: 7 } });
  assert.deepEqual(stopped, { status: "stopped", activePid: null, exitCode: 0 });
});

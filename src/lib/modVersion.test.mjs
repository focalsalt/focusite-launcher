import test from "node:test";
import assert from "node:assert/strict";
import { pendingDependencies, pickDefaultVersion } from "./modVersion.ts";

const v = (id, version_type, day) => ({ id, version_type, date_published: `2026-01-${day}T00:00:00Z` });

test("default version is the newest release, then beta, then alpha", () => {
  const all = [v("a", "alpha", "09"), v("r1", "release", "01"), v("b", "beta", "08"), v("r2", "release", "02")];
  assert.equal(pickDefaultVersion(all).id, "r2");
  assert.equal(pickDefaultVersion(all.filter((x) => x.version_type !== "release")).id, "b");
  assert.equal(pickDefaultVersion([v("a1", "alpha", "01"), v("a2", "alpha", "02")]).id, "a2");
  assert.equal(pickDefaultVersion([]), undefined);
});

test("only uninstalled required dependencies are offered; disabled ones are reported", () => {
  const found = pendingDependencies({
    required_dependencies: [
      { name: "new", already_installed: false },
      { name: "off", already_installed: true, installed_disabled: true },
      { name: "on", already_installed: true },
    ],
    conflict_warnings: ["w"],
  });
  assert.deepEqual(found.missing.map((d) => d.name), ["new"]);
  assert.deepEqual(found.disabled.map((d) => d.name), ["off"]);
  assert.deepEqual(found.warnings, ["w"]);
});

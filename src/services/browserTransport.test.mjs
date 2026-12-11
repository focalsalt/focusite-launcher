import test from "node:test";
import assert from "node:assert/strict";
import { createBrowserTransport, INSTANCES_STORAGE_KEY } from "./browserTransport.ts";

const fresh = () => {
  const data = new Map();
  const storage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) };
  return { data, transport: createBrowserTransport(() => storage) };
};

const create = (t, name) =>
  t.call("create_instance", { name, version: "1.20.1", loader: "Vanilla", loaderVersion: null, description: null, iconBytes: null });

test("creates, lists and deletes instances in storage", async () => {
  const { data, transport } = fresh();
  assert.deepEqual(await transport.call("list_instances"), []);
  const made = await create(transport, "a:b");
  assert.equal(made.id, "a_b");
  assert.equal(made.loaderVersion, undefined);
  assert.equal(JSON.parse(data.get(INSTANCES_STORAGE_KEY)).length, 1);
  await transport.call("delete_instance", { id: "a_b" });
  assert.deepEqual(await transport.call("list_instances"), []);
});

test("renames with or without the folder id, and refuses unknown ids", async () => {
  const { transport } = fresh();
  await create(transport, "one");
  const keep = await transport.call("rename_instance", { currentId: "one", newName: "two", renameFolder: false });
  assert.deepEqual([keep.id, keep.name], ["one", "two"]);
  const moved = await transport.call("rename_instance", { currentId: "one", newName: "x/y", renameFolder: true });
  assert.deepEqual([moved.id, moved.name], ["x_y", "x/y"]);
  await assert.rejects(transport.call("rename_instance", { currentId: "nope", newName: "n", renameFolder: false }), /not found/);
});

test("settings: null leaves a value, empty javaPath and zero size clear it", async () => {
  const { transport } = fresh();
  await create(transport, "s");
  const none = { minMemoryMb: null, maxMemoryMb: null, jvmArgs: null, showLogOnLaunch: null, customJvmArgs: null, environmentVars: null, customGameArgs: null };
  const set = await transport.call("update_instance_settings", {
    ...none, instanceId: "s", javaPath: "C:/java", windowWidth: 800, windowHeight: 600, group: "g", description: "  hi  ", maxMemoryMb: 4096,
  });
  assert.deepEqual([set.javaPath, set.windowWidth, set.group, set.description, set.maxMemoryMb], ["C:/java", 800, "g", "hi", 4096]);
  const kept = await transport.call("update_instance_settings", { ...none, instanceId: "s", javaPath: null, windowWidth: null, windowHeight: null, group: null, description: null });
  assert.deepEqual([kept.javaPath, kept.windowWidth, kept.group, kept.description], ["C:/java", 800, "g", "hi"]);
  const cleared = await transport.call("update_instance_settings", { ...none, instanceId: "s", javaPath: "", windowWidth: 0, windowHeight: 0, group: null, description: "  " });
  assert.deepEqual([cleared.javaPath, cleared.windowWidth, cleared.windowHeight, cleared.description], [undefined, undefined, undefined, undefined]);
});

test("file commands are quiet, list commands are empty, unknown commands are refused", async () => {
  const { transport } = fresh();
  assert.equal(await transport.call("toggle_mod_state", { instanceId: "x", filename: "a.jar", enabled: false }), undefined);
  assert.deepEqual(await transport.call("list_instance_mods", { instanceId: "x" }), []);
  assert.equal(await transport.call("watch_instance_files", { instanceId: "x" }), false);
  assert.deepEqual(await transport.stream("get_mod_sides", { instanceId: "x" }, "onBatch", () => {}), { modrinthFailed: false });
  await assert.rejects(transport.call("setup_instance", {}), /only available in desktop/);
  await assert.rejects(transport.call("ping_server_cmd", { host: "h", port: null }), /only available in desktop/);
});

import test from "node:test";
import assert from "node:assert/strict";
import { createBrowserTransport } from "../browserTransport.ts";
import { ACCOUNTS_STORAGE_KEY } from "./auth.ts";
import { SETTINGS_STORAGE_KEY } from "./settings.ts";

const fresh = (seed = {}) => {
  const data = new Map(Object.entries(seed));
  const storage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) };
  return { data, transport: createBrowserTransport(() => storage) };
};

const accounts = [
  { id: "a", name: "A", isActive: true },
  { id: "b", name: "B", isActive: false },
];

test("accounts: list, activate, remove and skin update persist in storage", async () => {
  const { data, transport } = fresh({ [ACCOUNTS_STORAGE_KEY]: JSON.stringify(accounts) });
  assert.equal((await transport.call("auth_list_accounts")).length, 2);

  await transport.call("auth_set_active_account", { id: "b" });
  const afterActive = JSON.parse(data.get(ACCOUNTS_STORAGE_KEY));
  assert.deepEqual(afterActive.map((a) => a.isActive), [false, true]);

  await transport.call("auth_update_account_skin", { id: "a", skinUrl: "s.png", capeUrl: undefined });
  assert.equal(JSON.parse(data.get(ACCOUNTS_STORAGE_KEY))[0].skinUrl, "s.png");

  await transport.call("auth_remove_account", { id: "a" });
  assert.deepEqual((await transport.call("auth_list_accounts")).map((a) => a.id), ["b"]);
});

test("accounts: nothing stored lists empty, sign-in is refused, refresh answers null", async () => {
  const { transport } = fresh();
  assert.deepEqual(await transport.call("auth_list_accounts"), []);
  await assert.rejects(transport.call("auth_start_device_code"), /MissingClientId/);
  assert.deepEqual(await transport.call("auth_poll_device_code", { deviceCode: "x" }), {
    status: "error",
    error_message: "E_BROWSER_LOGIN_UNSUPPORTED",
  });
  assert.equal(await transport.call("auth_refresh_profile", { id: "a" }), null);
});

const update = (t, patch) =>
  t.call("update_launcher_settings", {
    enableBmclapiMirror: null,
    curseforgeApiKey: null,
    soundEnabled: null,
    instancesDir: null,
    locationEnabled: null,
    instanceDefaults: null,
    ...patch,
  });

test("settings: defaults, null leaves a value, empty string clears key and folder", async () => {
  const { data, transport } = fresh();
  assert.deepEqual(await transport.call("get_launcher_settings"), { enableBmclapiMirror: false, curseforgeApiKey: null, soundEnabled: true });
  assert.equal(await transport.call("get_instances_dir_path"), "");

  const set = await update(transport, { curseforgeApiKey: "key", instancesDir: "D:/x", enableBmclapiMirror: true });
  assert.equal(set.curseforgeApiKey, "key");
  assert.equal(set.instancesDir, "D:/x");
  assert.equal(set.soundEnabled, true);

  const untouched = await update(transport, { locationEnabled: false });
  assert.equal(untouched.curseforgeApiKey, "key");
  assert.equal(untouched.locationEnabled, false);

  const cleared = await update(transport, { curseforgeApiKey: "", instancesDir: "" });
  assert.equal(cleared.curseforgeApiKey, null);
  assert.equal(cleared.instancesDir, null);
  assert.equal(JSON.parse(data.get(SETTINGS_STORAGE_KEY)).enableBmclapiMirror, true);
});

test("skins and modpacks: refused, empty or quiet as the desktop-only commands should be", async () => {
  const { transport } = fresh();
  assert.deepEqual(await transport.call("skin_list_local"), []);
  assert.equal(await transport.call("skin_delete_local", { filename: "a.png" }), undefined);
  await assert.rejects(transport.call("skin_save_local", { name: "a", bytes: [] }), /E_BROWSER_SKIN_UNSUPPORTED/);

  await assert.rejects(transport.call("import_modpack", {}), /Modpack import is only available in the desktop app/);
  await assert.rejects(transport.call("import_modrinth_modpack", {}), /Online modpack import is only available in the desktop app/);
  const missing = [{ projectId: 1 }];
  assert.equal(await transport.call("rescan_instance_missing_mods", { instanceId: "i", missingMods: missing }), missing);
  assert.equal(await transport.call("curseforge_key_configured"), false);
  assert.deepEqual(await transport.call("find_missing_in_downloads", {}), []);
});

test("commands with no stand-in are refused, and listening gives a stop function", async () => {
  const { transport } = fresh();
  await assert.rejects(transport.call("workshop_get_project", {}), /only available in desktop environment/);
  const stop = await transport.listen("some-event", () => assert.fail("no events without the desktop shell"));
  assert.equal(typeof stop, "function");
  stop();
});

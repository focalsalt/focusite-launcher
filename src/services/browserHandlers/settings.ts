//! Launcher settings without the desktop shell: kept in local storage.

import type { LauncherSettingsDto } from "../settingsService.ts";
import { readJson, type Handlers, type StorageLike } from "./types.ts";

export const SETTINGS_STORAGE_KEY = "focusite_launcher_settings_v26";

const DEFAULTS: LauncherSettingsDto = { enableBmclapiMirror: false, curseforgeApiKey: null, soundEnabled: true };

/** A command argument the caller set; the desktop command reads null as "leave as is". */
const given = (value: unknown) => value !== null && value !== undefined;

export function settingsHandlers(storage: () => StorageLike): Handlers {
  const load = () => readJson<LauncherSettingsDto>(storage(), SETTINGS_STORAGE_KEY, DEFAULTS);

  return {
    get_instances_dir_path: () => "",
    get_launcher_settings: load,
    // Arguments follow the desktop command: null means "leave as is", and "" clears the key or folder.
    update_launcher_settings: (a) => {
      const current = load();
      const updated: LauncherSettingsDto = {
        enableBmclapiMirror: (a.enableBmclapiMirror as boolean | null) ?? current.enableBmclapiMirror,
        curseforgeApiKey: given(a.curseforgeApiKey) ? (a.curseforgeApiKey as string) || null : current.curseforgeApiKey,
        soundEnabled: (a.soundEnabled as boolean | null) ?? current.soundEnabled,
        instancesDir: given(a.instancesDir) ? (a.instancesDir as string) || null : current.instancesDir,
        locationEnabled: (a.locationEnabled as boolean | null) ?? current.locationEnabled,
        instanceDefaults: (a.instanceDefaults as LauncherSettingsDto["instanceDefaults"] | null) ?? current.instanceDefaults,
      };
      storage().setItem(SETTINGS_STORAGE_KEY, JSON.stringify(updated));
      return updated;
    },
  };
}

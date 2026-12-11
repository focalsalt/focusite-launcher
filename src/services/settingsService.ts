//! Launcher settings. Where the commands run (Tauri backend or the browser stand-in) is decided in `transport.ts`.

import { transport } from "./transport";

/** Values a newly created instance starts with; unset fields keep the built-in defaults. */
export interface InstanceDefaults {
  minMemoryMb?: number;
  maxMemoryMb?: number;
  customJvmArgs?: string[];
}

export interface LauncherSettingsDto {
  instanceDefaults?: InstanceDefaults;
  enableBmclapiMirror: boolean;
  curseforgeApiKey?: string | null;
  soundEnabled: boolean;
  instancesDir?: string | null;
  /** Camp location (real sunrise/sunset and weather); null or missing = the user was not asked yet. */
  locationEnabled?: boolean | null;
}

/** Fired on `window` after the camp location choice changes, so the camp can react at once. */
export const LOCATION_SETTING_EVENT = "focusite:location-setting";

const { call } = transport;

export const settingsService = {
  /** Folder instances are stored in right now (custom or default). */
  getInstancesDir: () => call<string>("get_instances_dir_path"),

  getSettings: () => call<LauncherSettingsDto>("get_launcher_settings"),

  async updateSettings(params: {
    enableBmclapiMirror?: boolean;
    curseforgeApiKey?: string | null;
    soundEnabled?: boolean;
    /** Empty string resets to the default folder. */
    instancesDir?: string;
    locationEnabled?: boolean;
    instanceDefaults?: InstanceDefaults;
  }): Promise<LauncherSettingsDto> {
    const saved = await call<LauncherSettingsDto>("update_launcher_settings", {
      enableBmclapiMirror: params.enableBmclapiMirror ?? null,
      curseforgeApiKey: params.curseforgeApiKey !== undefined ? params.curseforgeApiKey : null,
      soundEnabled: params.soundEnabled ?? null,
      instancesDir: params.instancesDir ?? null,
      locationEnabled: params.locationEnabled ?? null,
      instanceDefaults: params.instanceDefaults ?? null,
    });
    if (params.locationEnabled !== undefined) window.dispatchEvent(new Event(LOCATION_SETTING_EVENT));
    return saved;
  },
};

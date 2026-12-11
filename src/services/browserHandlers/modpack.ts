//! Modpack commands without the desktop shell: imports are refused, the rest is quiet or empty.

import { empty, quiet, type Handlers } from "./types.ts";

export const modpackHandlers: Handlers = {
  import_modpack: () => {
    throw new Error("Modpack import is only available in the desktop app");
  },
  import_modrinth_modpack: () => {
    throw new Error("Online modpack import is only available in the desktop app");
  },
  rescan_instance_missing_mods: (a) => a.missingMods,
  curseforge_key_configured: () => false,
  ...quiet(["cancel_job"]),
  ...empty(["find_missing_in_downloads"]),
};

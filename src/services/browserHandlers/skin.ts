//! Skin commands without the desktop shell: no local skins, and none can be saved.

import { empty, quiet, type Handlers } from "./types.ts";

export const skinHandlers: Handlers = {
  skin_save_local: () => {
    throw new Error("E_BROWSER_SKIN_UNSUPPORTED");
  },
  ...empty(["skin_list_local"]),
  ...quiet(["skin_delete_local"]),
};

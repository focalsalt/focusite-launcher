//! Account commands without the desktop shell: accounts are kept in local storage, and signing in is refused.

import type { UserAccount } from "@/types/navigation";
import { readJson, type Handlers, type StorageLike } from "./types.ts";

export const ACCOUNTS_STORAGE_KEY = "focusite_accounts_v26";

export function authHandlers(storage: () => StorageLike): Handlers {
  const load = () => readJson<UserAccount[]>(storage(), ACCOUNTS_STORAGE_KEY, []);
  const save = (list: UserAccount[]) => storage().setItem(ACCOUNTS_STORAGE_KEY, JSON.stringify(list));

  return {
    auth_start_device_code: () => {
      throw new Error("MissingClientId");
    },
    auth_poll_device_code: () => ({ status: "error", error_message: "E_BROWSER_LOGIN_UNSUPPORTED" }),
    auth_list_accounts: load,
    auth_remove_account: (a) => save(load().filter((acc) => acc.id !== a.id)),
    auth_set_active_account: (a) => save(load().map((acc) => ({ ...acc, isActive: acc.id === a.id }))),
    auth_refresh_profile: () => null,
    auth_update_account_skin: (a) =>
      save(
        load().map((acc) =>
          acc.id === a.id
            ? { ...acc, skinUrl: (a.skinUrl as string | undefined) ?? acc.skinUrl, capeUrl: (a.capeUrl as string | undefined) ?? acc.capeUrl }
            : acc,
        ),
      ),
  };
}

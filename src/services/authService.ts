//! Microsoft Device Code authentication and the stored accounts. Where the commands run (Tauri backend or the browser stand-in) is decided in `transport.ts`.

import { UserAccount } from "@/types/navigation";
import { transport } from "./transport";

export interface DeviceCodeInfo {
  user_code: string;
  device_code: string;
  verification_uri: string;
  expires_in: number;
  interval: number;
  message?: string;
}

export interface DevicePollResult {
  status: "pending" | "slow_down" | "success" | "expired" | "error";
  account?: UserAccount;
  error_message?: string;
}

const { call } = transport;

export const authService = {
  /** Starts Microsoft Device Authorization flow. */
  startDeviceCode: () => call<DeviceCodeInfo>("auth_start_device_code"),

  /** Polls token endpoint with device_code. */
  pollDeviceCode: (deviceCode: string) => call<DevicePollResult>("auth_poll_device_code", { deviceCode }),

  /** Lists all stored accounts. */
  listAccounts: () => call<UserAccount[]>("auth_list_accounts"),

  /** Removes an account. */
  removeAccount: (id: string) => call<void>("auth_remove_account", { id }),

  /** Sets the active account. */
  setActiveAccount: (id: string) => call<void>("auth_set_active_account", { id }),

  /** Refreshes account profile and owned capes from Mojang services. */
  refreshProfile: (id: string): Promise<UserAccount | null> =>
    // Best effort: the caller keeps the stored profile when the refresh fails.
    call<UserAccount | null>("auth_refresh_profile", { id }).catch((err) => {
      console.warn("auth_refresh_profile:", err);
      return null;
    }),

  /** Updates an account's skin and cape URLs. */
  updateAccountSkin: (id: string, skinUrl?: string, capeUrl?: string) => call<void>("auth_update_account_skin", { id, skinUrl, capeUrl }),
};

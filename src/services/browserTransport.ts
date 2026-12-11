//! The browser-only stand-in for the Tauri backend: what `pnpm dev` without the desktop shell runs against.
//! Each domain's handlers live in `browserHandlers/`; a command with no handler is refused.

import type { Transport } from "./transport";
import { authHandlers } from "./browserHandlers/auth.ts";
import { instanceHandlers } from "./browserHandlers/instances.ts";
import { modpackHandlers } from "./browserHandlers/modpack.ts";
import { settingsHandlers } from "./browserHandlers/settings.ts";
import { skinHandlers } from "./browserHandlers/skin.ts";
import type { Args, Handlers, StorageLike } from "./browserHandlers/types.ts";

export { INSTANCES_STORAGE_KEY } from "./browserHandlers/instances.ts";

export function createBrowserTransport(storage: () => StorageLike): Transport {
  const handlers: Handlers = {
    ...instanceHandlers(storage),
    ...authHandlers(storage),
    ...settingsHandlers(storage),
    ...skinHandlers,
    ...modpackHandlers,
  };

  const call = async <T>(command: string, args: Args = {}): Promise<T> => {
    const handler = handlers[command];
    if (!handler) throw new Error(`${command} is only available in desktop environment`);
    return (await handler(args)) as T;
  };
  // No events happen without the desktop shell, so there is nothing to stop listening to.
  return { call, stream: (command, args) => call(command, args), listen: () => Promise.resolve(() => {}) };
}

export const browserTransport = /* @__PURE__ */ createBrowserTransport(() => localStorage);

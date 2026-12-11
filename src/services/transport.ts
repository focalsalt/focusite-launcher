//! Where the services send their commands: the Tauri backend in the desktop app, a local stand-in in a plain browser.

import { Channel, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { isTauri } from "@/lib/tauri";
import { browserTransport } from "./browserTransport";

export interface Transport {
  call<T>(command: string, args?: Record<string, unknown>): Promise<T>;
  /** Like `call`, with a channel under `args[channelKey]` whose messages go to `onMessage` while the command runs. */
  stream<M, T>(command: string, args: Record<string, unknown>, channelKey: string, onMessage: (message: M) => void): Promise<T>;
  /** Delivers the payload of each `event`; resolves to the function that stops listening. */
  listen<T>(event: string, onEvent: (payload: T) => void): Promise<() => void>;
}

const tauriTransport: Transport = {
  call: (command, args) => invoke(command, args),
  stream: (command, args, channelKey, onMessage) => {
    const channel = new Channel<never>();
    channel.onmessage = onMessage as never;
    return invoke(command, { ...args, [channelKey]: channel });
  },
  listen: (event, onEvent) => listen(event, (e) => onEvent(e.payload as never)),
};

/** Whether this runs in the desktop app. A `tauri build` knows at compile time, so the browser side is not bundled. */
export const isDesktop = (): boolean => __DESKTOP_ONLY__ || isTauri();

/** Picks the side per call. */
const side = () => (__DESKTOP_ONLY__ || isTauri() ? tauriTransport : browserTransport);

export const transport: Transport = {
  call: (command, args) => side().call(command, args),
  stream: (command, args, channelKey, onMessage) => side().stream(command, args, channelKey, onMessage),
  listen: (event, onEvent) => side().listen(event, onEvent),
};

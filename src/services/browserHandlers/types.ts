//! Shared shapes of the browser stand-ins: one handler per command the desktop backend would answer.

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export type Args = Record<string, unknown>;
export type Handler = (args: Args) => unknown;
export type Handlers = Record<string, Handler>;

/** Handlers for commands that do nothing without the desktop shell. */
export const quiet = (commands: string[]): Handlers => Object.fromEntries(commands.map((c) => [c, () => undefined]));

/** Handlers for commands whose answer is a list, and an empty one without the desktop shell. */
export const empty = (commands: string[]): Handlers => Object.fromEntries(commands.map((c) => [c, () => []]));

/** Reads a JSON value kept in storage; `fallback` when it is missing or unreadable. */
export function readJson<T>(storage: StorageLike, key: string, fallback: T): T {
  const saved = storage.getItem(key);
  if (!saved) return fallback;
  try {
    return JSON.parse(saved) as T;
  } catch (e) {
    console.error(`Failed to parse ${key} from storage:`, e);
    return fallback;
  }
}

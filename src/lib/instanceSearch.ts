// The instance search text. A store of its own so typing re-renders only the input and the list, not the app.
import { useSyncExternalStore } from "react";

let query = "";
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const setInstanceSearch = (next: string): void => {
  query = next;
  listeners.forEach((l) => l());
};

export const useInstanceSearch = (): string => useSyncExternalStore(subscribe, () => query);

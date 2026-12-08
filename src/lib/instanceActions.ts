import { useSyncExternalStore } from "react";
import type { MinecraftInstance } from "@/types/navigation";

/** An instance action that needs a dialog; shown by `InstanceActionHost`, so any page can ask for one. */
export interface InstanceActionRequest {
  kind: "duplicate" | "delete" | "export";
  instance: MinecraftInstance;
}

let current: InstanceActionRequest | null = null;
const listeners = new Set<() => void>();

const set = (next: InstanceActionRequest | null) => {
  current = next;
  listeners.forEach((l) => l());
};

export const requestInstanceAction = (request: InstanceActionRequest) => set(request);
export const clearInstanceAction = () => set(null);

export function useInstanceAction(): InstanceActionRequest | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
  );
}

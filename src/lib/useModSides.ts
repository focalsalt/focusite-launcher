import { useEffect, useState } from "react";
import { instanceService, type ModFileInfo, type ModSideInfo } from "@/services/instanceService";
import { baseName, mergeModInfo } from "./modInfo";

interface State {
  instanceId: string;
  infos: Map<string, ModSideInfo>;
  /** Null while the check runs; set once it ended. */
  outcome: { failed: boolean; modrinthFailed: boolean } | null;
}

/**
 * Details of each mod of an instance, filled in mod by mod after the list itself is shown. Previous
 * details stay on screen while a changed list is checked again.
 */
export function useModSides(instanceId: string, mods: ModFileInfo[]) {
  const [state, setState] = useState<State | null>(null);
  const listKey = mods.map((m) => baseName(m.filename)).join("/");

  useEffect(() => {
    if (!listKey) return;
    let stale = false;
    const update = (change: (s: State) => State) =>
      setState((prev) => {
        const base: State =
          prev?.instanceId === instanceId ? prev : { instanceId, infos: new Map(), outcome: null };
        return change(base);
      });
    update((s) => ({ ...s, outcome: null }));
    instanceService
      .getModSides(instanceId, (batch) => {
        if (!stale) update((s) => ({ ...s, infos: mergeModInfo(s.infos, batch) }));
      })
      .then((result) => !stale && update((s) => ({ ...s, outcome: { failed: false, modrinthFailed: result.modrinthFailed } })))
      .catch((err) => {
        console.error("Failed to check mod sides:", err);
        if (!stale) update((s) => ({ ...s, outcome: { failed: true, modrinthFailed: false } }));
      });
    return () => {
      stale = true;
    };
  }, [instanceId, listKey]);

  const current = state?.instanceId === instanceId ? state : null;
  return {
    /** True until the check has ended. */
    isChecking: listKey !== "" && current?.outcome == null,
    failed: current?.outcome?.failed ?? false,
    modrinthFailed: current?.outcome?.modrinthFailed ?? false,
    get: (filename: string) => current?.infos.get(baseName(filename)),
  };
}

import { SetStateAction, useCallback, useEffect, useRef, useState } from "react";
import { instanceService, type InstanceStatusEvent } from "@/services/instanceService";
import type { MinecraftInstance } from "@/types/navigation";
import { EMPTY_FILES, getCachedFiles, InstanceFiles, setCachedFiles } from "@/lib/instanceFilesCache";
import { createRefreshGate, mergeChanged } from "@/lib/refreshGate";
import { listenSafe } from "@/lib/listenSafe";

type Kind = keyof InstanceFiles;

const ALL_KINDS: readonly Kind[] = ["mods", "coremods", "worlds", "servers", "screenshots", "resourcepacks", "shaderpacks"];

/** One loader per list, so a change in one folder reads only that folder. */
const LOADERS: { [K in Kind]: (instance: MinecraftInstance) => Promise<InstanceFiles[K]> } = {
  mods: (i) => instanceService.listInstanceMods(i.id),
  coremods: (i) =>
    i.capabilities?.modsTabMode === "legacydualnav" ? instanceService.listInstanceCoremods(i.id) : Promise.resolve([]),
  worlds: (i) => instanceService.listInstanceWorlds(i.id).catch(() => []),
  servers: (i) => instanceService.readInstanceServers(i.id).catch(() => []),
  screenshots: (i) => instanceService.listInstanceScreenshots(i.id),
  resourcepacks: (i) => instanceService.listInstanceResourcepacks(i.id),
  shaderpacks: (i) =>
    (i.capabilities?.supportsShaderpacks ?? true) ? instanceService.listInstanceShaderpacks(i.id) : Promise.resolve([]),
};

/**
 * Files of one instance, cached per instance. `isLoading` is true only while nothing is known yet, so a
 * page that was opened before shows its last listing immediately while it refreshes in the background.
 *
 * The lists stay current without the user doing anything: the window regaining focus reads everything, the
 * backend reports changes in the instance's folders while the page is open, and a game that ends reads the
 * lists it may have changed. A read that finds nothing new keeps the old lists, so nothing re-renders.
 */
export function useInstanceFiles(instance: MinecraftInstance | null) {
  const id = instance?.id;
  const [files, setFiles] = useState<InstanceFiles>(() => (id && getCachedFiles(id)) || EMPTY_FILES);
  const [isLoading, setIsLoading] = useState<boolean>(() => !!id && !getCachedFiles(id));
  const idRef = useRef(id);
  idRef.current = id;
  const instanceRef = useRef(instance);
  instanceRef.current = instance;

  const load = useCallback(async (kinds: readonly Kind[]) => {
    const inst = instanceRef.current;
    if (!inst) return;
    try {
      const loaded = await Promise.all(kinds.map(async (k) => [k, await LOADERS[k](inst)] as const));
      // Ignore a listing that arrives after the user moved to another instance.
      if (idRef.current !== inst.id) return;
      const changes = Object.fromEntries(loaded) as Partial<InstanceFiles>;
      setFiles((prev) => {
        const next = mergeChanged(prev, changes);
        if (next !== prev) setCachedFiles(inst.id, next);
        return next;
      });
    } catch (err) {
      console.error("Failed to list instance files:", err);
    } finally {
      if (idRef.current === inst.id) setIsLoading(false);
    }
  }, []);

  const refresh = useCallback(() => load(ALL_KINDS), [load]);

  useEffect(() => {
    if (!id) return;
    const cached = getCachedFiles(id);
    setFiles(cached ?? EMPTY_FILES);
    setIsLoading(!cached);
    void load(ALL_KINDS);
  }, [id, instance?.capabilities, load]);

  // Reads requested from outside (focus, folder changes, game exit) are batched: kinds asked for while a read
  // is in flight join one follow-up read.
  const pending = useRef(new Set<Kind>());
  const trigger = useRef<() => void>(null);
  if (!trigger.current) {
    trigger.current = createRefreshGate(async () => {
      const kinds = [...pending.current];
      pending.current.clear();
      await load(kinds);
    });
  }
  const request = useCallback((kinds: readonly Kind[]) => {
    kinds.forEach((k) => pending.current.add(k));
    trigger.current?.();
  }, []);

  useEffect(() => {
    if (!id) return;
    const onFocus = () => request(ALL_KINDS);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [id, request]);

  // The backend watches the open instance's folders; a new instance replaces the previous watch.
  useEffect(() => {
    if (id) void instanceService.watchInstanceFiles(id);
  }, [id]);
  useEffect(() => () => void instanceService.unwatchInstanceFiles(), []);

  useEffect(
    () =>
      listenSafe<{ instanceId: string; kinds: Kind[] }>("instance-files-changed", (event) => {
        if (event.payload.instanceId === idRef.current) request(event.payload.kinds);
      }),
    [request],
  );

  // The game writes worlds, screenshots and the server list while it runs and finishes on exit; folder watching
  // cannot see inside a world or the server list file, so read them once the game is over.
  useEffect(
    () =>
      listenSafe<InstanceStatusEvent>("instance-status", (event) => {
        const { instance_id, status } = event.payload;
        if (instance_id === idRef.current && (status === "stopped" || status === "crashed")) {
          request(["worlds", "screenshots", "servers"]);
        }
      }),
    [request],
  );

  /** Updates one list (like useState's setter) and keeps the cache in step. */
  const patch = useCallback(
    <K extends keyof InstanceFiles>(key: K, value: SetStateAction<InstanceFiles[K]>) => {
      setFiles((prev) => {
        const nextValue = typeof value === "function" ? (value as (p: InstanceFiles[K]) => InstanceFiles[K])(prev[key]) : value;
        const next = { ...prev, [key]: nextValue };
        if (idRef.current) setCachedFiles(idRef.current, next);
        return next;
      });
    },
    [],
  );

  return { files, isLoading, refresh, patch };
}

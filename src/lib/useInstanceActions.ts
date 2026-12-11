import { useState, type SetStateAction } from "react";
import { instanceService } from "@/services/instanceService";
import { toUserMessage } from "@/lib/errorMessage";
import { toast } from "@/lib/toast";
import { pickToggleTargets, withEnabled, type FileKind } from "@/lib/instanceFileActions";
import type { InstanceFiles } from "@/lib/instanceFilesCache";
import type { MinecraftInstance } from "@/types/navigation";

type SettingsChanges = Parameters<typeof instanceService.updateInstanceSettings>[1];

interface Options {
  instance: MinecraftInstance | null;
  isRunning: boolean;
  files: InstanceFiles;
  patch: <K extends keyof InstanceFiles>(key: K, value: SetStateAction<InstanceFiles[K]>) => void;
  refresh: () => unknown;
  onInstanceUpdated?: (updated: MinecraftInstance) => void;
}

/**
 * What the instance page does to an instance's files and settings. Switching files while the game runs waits for
 * the user's go-ahead (`pendingToggle`); the view shows that question and calls `confirmPending` or `cancelPending`.
 */
export function useInstanceActions({ instance, isRunning, files, patch, refresh, onInstanceUpdated }: Options) {
  const [pendingToggle, setPendingToggle] = useState<{ run: () => void } | null>(null);

  /** One mod or coremod: shows the new state at once, then reads the list back. */
  const applyToggle = async (kind: "mods" | "coremods", filename: string, enabled: boolean) => {
    if (!instance) return;
    patch(kind, (prev) => withEnabled(prev, filename, enabled));
    try {
      if (kind === "mods") {
        await instanceService.toggleModState(instance.id, filename, enabled);
        patch("mods", await instanceService.listInstanceMods(instance.id));
      } else {
        await instanceService.toggleCoremodState(instance.id, filename, enabled);
        patch("coremods", await instanceService.listInstanceCoremods(instance.id));
      }
    } catch (err) {
      console.error(`Failed to toggle ${kind === "mods" ? "mod" : "coremod"}:`, err);
      refresh();
    }
  };

  const toggleMod = (filename: string, enabled: boolean) =>
    isRunning ? setPendingToggle({ run: () => void applyToggle("mods", filename, enabled) }) : applyToggle("mods", filename, enabled);
  const toggleCoremod = (filename: string, enabled: boolean) =>
    isRunning ? setPendingToggle({ run: () => void applyToggle("coremods", filename, enabled) }) : applyToggle("coremods", filename, enabled);

  const bulkToggle = async (kind: FileKind, filenames: string[], enabled: boolean) => {
    if (!instance) return;
    const run = async () => {
      const toggle = (f: string) =>
        kind === "resourcepacks" || kind === "shaderpacks"
          ? instanceService.togglePackState(instance.id, kind, f, enabled)
          : kind === "mods"
            ? instanceService.toggleModState(instance.id, f, enabled)
            : instanceService.toggleCoremodState(instance.id, f, enabled);
      const todo = pickToggleTargets(files[kind], filenames, enabled);
      const results = await Promise.allSettled(todo.map(toggle));
      const failed = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
      if (failed) toast(toUserMessage(failed.reason), "error");
      refresh();
    };
    if (isRunning) setPendingToggle({ run: () => void run() });
    else await run();
  };

  const togglePack = (kind: "resourcepacks" | "shaderpacks", filename: string, enabled: boolean) => bulkToggle(kind, [filename], enabled);

  const bulkDelete = async (kind: FileKind, filenames: string[]) => {
    if (!instance) return;
    // A running game holds its mods open: adding is fine, removing is not.
    if (isRunning && (kind === "mods" || kind === "coremods")) return;
    try {
      await instanceService.deleteInstanceFiles(instance.id, kind, filenames);
    } catch (err) {
      toast(toUserMessage(err), "error");
    }
    refresh();
  };

  /** Saves launch settings to disk and hands the updated instance up; `label` names the setting in the failure log. */
  const saveSettings = async (changes: SettingsChanges, label: string) => {
    if (!instance) return;
    try {
      const updated = await instanceService.updateInstanceSettings(instance.id, changes);
      onInstanceUpdated?.(updated);
    } catch (err) {
      console.error(`Failed to persist ${label}:`, err);
    }
  };

  const cancelPending = () => setPendingToggle(null);
  const confirmPending = () => {
    const p = pendingToggle;
    setPendingToggle(null);
    p?.run();
  };

  return { toggleMod, toggleCoremod, togglePack, bulkToggle, bulkDelete, saveSettings, pendingToggle, confirmPending, cancelPending };
}

//! Instance commands without the desktop shell: instances are kept in local storage, the rest is quiet or empty.

import type { MinecraftInstance } from "@/types/navigation";
import { empty, quiet, readJson, type Handlers, type StorageLike } from "./types.ts";

export const INSTANCES_STORAGE_KEY = "focusite_instances_v26";

const folderId = (name: string) => name.trim().replace(/[<>:"/\\|?*]/g, "_");

export function instanceHandlers(storage: () => StorageLike): Handlers {
  const load = (): MinecraftInstance[] => readJson<MinecraftInstance[]>(storage(), INSTANCES_STORAGE_KEY, []);
  const save = (list: MinecraftInstance[]) => storage().setItem(INSTANCES_STORAGE_KEY, JSON.stringify(list));
  const find = (id: unknown) => {
    const target = load().find((it) => it.id === id);
    if (!target) throw new Error(`Instance ${id} not found`);
    return target;
  };

  return {
    list_instances: load,

    create_instance: (a) => {
      const name = a.name as string;
      const created: MinecraftInstance = {
        id: folderId(name) || `inst-${Date.now()}`,
        name,
        version: a.version as string,
        loader: a.loader as MinecraftInstance["loader"],
        loaderVersion: (a.loaderVersion as string | null) ?? undefined,
        description: (a.description as string | null) ?? undefined,
        hasIcon: !!a.iconBytes,
        modCount: 0,
        isFavorite: false,
      };
      save([...load(), created]);
      return created;
    },

    rename_instance: (a) => {
      const target = find(a.currentId);
      const updated: MinecraftInstance = {
        ...target,
        id: a.renameFolder ? folderId(a.newName as string) : (a.currentId as string),
        name: a.newName as string,
      };
      save(load().map((it) => (it.id === a.currentId ? updated : it)));
      return updated;
    },

    delete_instance: (a) => save(load().filter((it) => it.id !== a.id)),

    duplicate_instance: (a) => {
      const source = find(a.sourceId);
      const newName = a.newName as string;
      const copy: MinecraftInstance = { ...source, id: folderId(newName) || `inst-${Date.now()}`, name: newName };
      save([...load(), copy]);
      return copy;
    },

    // Arguments follow the desktop command: null means "leave as is", and `javaPath` "" clears the choice.
    update_instance_settings: (a) => {
      const target = find(a.instanceId);
      const size = (next: unknown, old: number | undefined) => (next ? (next as number) : next === 0 ? undefined : old);
      const updated: MinecraftInstance = {
        ...target,
        minMemoryMb: (a.minMemoryMb as number | null) ?? target.minMemoryMb,
        maxMemoryMb: (a.maxMemoryMb as number | null) ?? target.maxMemoryMb,
        javaPath: a.javaPath === null ? target.javaPath : a.javaPath === "" ? undefined : (a.javaPath as string),
        jvmArgs: (a.jvmArgs as string[] | null) ?? target.jvmArgs,
        showLogOnLaunch: (a.showLogOnLaunch as boolean | null) ?? target.showLogOnLaunch,
        windowWidth: size(a.windowWidth, target.windowWidth),
        windowHeight: size(a.windowHeight, target.windowHeight),
        group: a.group !== null ? (a.group as string) : target.group,
        customJvmArgs: (a.customJvmArgs as string[] | null) ?? target.customJvmArgs,
        environmentVars: (a.environmentVars as Record<string, string> | null) ?? target.environmentVars,
        customGameArgs: (a.customGameArgs as string[] | null) ?? target.customGameArgs,
        description: a.description !== null ? (a.description as string).trim() || undefined : target.description,
      };
      save(load().map((it) => (it.id === a.instanceId ? updated : it)));
      return updated;
    },

    instance_folder_is_link: () => false,
    world_backup_default_path: (a) => `${String(a.worldName)}_backup.zip`,
    watch_instance_files: () => false,
    get_instance_running_status: () => null,
    get_mod_sides: () => ({ modrinthFailed: false }),
    launch_instance: () => {
      console.warn("Simulating launch in browser development mode");
      return 9999;
    },
    ping_server_cmd: () => {
      throw new Error("pingServer is only available in desktop environment");
    },

    ...quiet([
      "open_instance_directory",
      "toggle_mod_state",
      "toggle_pack_state",
      "delete_instance_files",
      "open_instance_screenshot",
      "delete_instance_screenshot",
      "unwatch_instance_files",
      "set_unconfigured_folder_ignored",
      "kill_instance",
      "toggle_coremod_state",
      "rename_instance_world_cmd",
      "open_instance_log_window",
      "delete_world_datapack_cmd",
      "open_world_datapacks_dir_cmd",
      "delete_instance_world_cmd",
      "backup_instance_world_cmd",
      "save_instance_servers_cmd",
    ]),
    ...empty([
      "list_instance_mods",
      "list_instance_screenshots",
      "list_system_javas",
      "list_unconfigured_folders",
      "get_running_instances",
      "list_instance_coremods",
      "list_instance_resourcepacks",
      "list_instance_shaderpacks",
      "get_instance_log_buffer",
      "list_instance_worlds_cmd",
      "list_instance_log_files",
      "list_world_datapacks_cmd",
      "read_instance_servers_cmd",
    ]),
  };
}

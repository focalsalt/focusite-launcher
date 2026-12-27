//! Instance commands, as typed calls. Where they run (Tauri backend or the browser stand-in) is decided in `transport.ts`.

import { LoaderType, MinecraftInstance, PackFileInfo } from "@/types/navigation";
import { transport } from "./transport";

export interface ModFileInfo {
  filename: string;
  sizeBytes: number;
  size_bytes?: number;
  enabled: boolean;
}

export type ModSide = "client" | "server" | "both" | "unknown";

export interface ModSideInfo {
  filename: string;
  /** Declared by the mod file itself; null when it does not say. */
  name: string | null;
  version: string | null;
  mcVersion: string | null;
  side: ModSide;
  /** Null when the side is unknown. */
  source: "jar" | "modrinth" | null;
  /** `data:` URI or image URL; null when the mod has none. */
  icon: string | null;
  /** The side may still change once Modrinth has answered. */
  pending: boolean;
}

export interface ModSides {
  modrinthFailed: boolean;
}

export interface ScreenshotFileInfo {
  name: string;
  path: string;
  createdAt: string;
  created_at?: string;
}

export interface CreateInstanceParams {
  name: string;
  version: string;
  loader: LoaderType;
  loaderVersion?: string;
  description?: string;
  iconBytes?: number[] | Uint8Array;
  customJarName?: string;
  customJarBytes?: number[] | Uint8Array;
}

export interface JavaInstallationDto {
  path: string;
  major_version: number;
  version_string: string;
  vendor: string;
  is_64_bit: boolean;
  is_managed: boolean;
}

export interface InstanceLogEvent {
  instance_id: string;
  stream: "stdout" | "stderr" | "system" | "error";
  line: string;
  timestamp: number;
}

export interface InstanceStatusEvent {
  instance_id: string;
  status: "launching" | "running" | "stopped" | "crashed";
  exit_code?: number | null;
  pid?: number | null;
}

export interface WorldSummary {
  folder_name: string;
  name: string;
  /** Null when the world files hold none. */
  seed: string | null;
  game_mode: number;
  is_hardcore: boolean;
  last_played: number;
  version_name: string;
  icon_base64?: string;
}

export interface LogFileEntry {
  name: string;
  kind: "log" | "crash";
  size: number;
  /** Modification time, Unix epoch milliseconds. */
  modified: number;
}

export interface DatapackEntry {
  file_name: string;
  is_dir: boolean;
  size_bytes: number;
  icon?: string | null;
}

export interface ServerEntry {
  name: string;
  ip: string;
  icon_base64?: string;
  /** Server resource pack: 1 accept, 0 refuse, null or missing ask on join. */
  accept_textures?: number | null;
}

export interface ServerPingResult {
  motd: string;
  online_players: number;
  max_players: number;
  version_name: string;
  protocol_version: number;
  latency_ms: number;
  favicon_base64?: string;
}

/** A folder of the instances directory that has no config of ours. */
export interface UnconfiguredFolder {
  id: string;
  ignored: boolean;
  /** False when the backend would refuse this folder name as an instance id. */
  valid: boolean;
}

const { call } = transport;

export const instanceService = {
  /** Instances found on disk (in a plain browser: the ones kept in local storage). */
  listInstances: () => call<MinecraftInstance[]>("list_instances"),

  /** Jar file names stored in the instance's `custom_jar` folder. */
  listCustomJars: (instanceId: string) => call<string[]>("list_custom_jars", { instanceId }),

  /** Saves a custom loader jar into the instance's `custom_jar` folder; returns the stored name. */
  saveCustomJar: (instanceId: string, name: string, bytes: number[]) => call<string>("save_custom_jar", { instanceId, name, bytes }),

  /** First-time setup of a folder that has no config of ours. */
  setupInstance: (params: { instanceId: string; name: string; version: string; loader: LoaderType; loaderVersion?: string }) =>
    call<MinecraftInstance>("setup_instance", {
      instanceId: params.instanceId,
      name: params.name,
      version: params.version,
      loader: params.loader,
      loaderVersion: params.loaderVersion || null,
    }),

  /** Creates an instance with optional icon, loader version, description, and custom loader jar. */
  createInstance: (params: CreateInstanceParams) =>
    call<MinecraftInstance>("create_instance", {
      name: params.name,
      version: params.version,
      loader: params.loader,
      loaderVersion: params.loaderVersion || null,
      description: params.description || null,
      iconBytes: params.iconBytes ? Array.from(params.iconBytes) : null,
      customJarName: params.customJarName || null,
      customJarBytes: params.customJarBytes ? Array.from(params.customJarBytes) : null,
    }),

  /** Renames an instance, optionally renaming the underlying disk folder. */
  renameInstance: (currentId: string, newName: string, renameFolder: boolean) =>
    call<MinecraftInstance>("rename_instance", { currentId, newName, renameFolder }),

  /** Opens the instance directory or a subfolder in the native file explorer. */
  openInstanceDirectory: (
    instanceId: string,
    target: "mods" | "coremods" | "saves" | "screenshots" | "resourcepacks" | "texturepacks" | "shaderpacks" | "minecraft" | "root" = "root",
  ) => call<void>("open_instance_directory", { instanceId, target }),

  /** Toggles a mod's enabled state by renaming .jar <-> .jar.disabled. */
  toggleModState: (instanceId: string, filename: string, enabled: boolean) => call<void>("toggle_mod_state", { instanceId, filename, enabled }),

  /** Switches a `.zip` resource pack or shader pack on or off. */
  togglePackState: (instanceId: string, kind: "resourcepacks" | "shaderpacks", filename: string, enabled: boolean) =>
    call<void>("toggle_pack_state", { instanceId, kind, filename, enabled }),

  /** Permanently deletes files of one folder; refused while the game runs. */
  deleteInstanceFiles: (instanceId: string, kind: "mods" | "coremods" | "resourcepacks" | "shaderpacks", filenames: string[]) =>
    call<void>("delete_instance_files", { instanceId, kind, filenames }),

  /** Whether the instance folder is a link to data kept elsewhere (deleting then only removes the link). */
  isInstanceFolderLink: (id: string) => call<boolean>("instance_folder_is_link", { id }),

  /** Removes an instance from disk. */
  deleteInstance: (id: string) => call<void>("delete_instance", { id }),

  /**
   * Details of each jar in the mods folder, handed to `onBatch` as they are read; may ask Modrinth,
   * so the returned promise settles later than the first batches.
   */
  getModSides: (instanceId: string, onBatch: (mods: ModSideInfo[]) => void) =>
    transport.stream<ModSideInfo[], ModSides>("get_mod_sides", { instanceId }, "onBatch", onBatch),

  /** Scans and returns all mods in the instance's mods directory. */
  listInstanceMods: (instanceId: string) => call<ModFileInfo[]>("list_instance_mods", { instanceId }),

  /** Opens one screenshot (a bare file name from the screenshots folder) in the default image viewer. */
  openInstanceScreenshot: (instanceId: string, fileName: string) => call<void>("open_instance_screenshot", { instanceId, fileName }),

  deleteInstanceScreenshot: (instanceId: string, fileName: string) => call<void>("delete_instance_screenshot", { instanceId, fileName }),

  /**
   * Starts reporting changes in the instance's folders (the `instance-files-changed` event), replacing the watch of
   * the previous instance. False when nothing could be watched; the lists still refresh on focus.
   */
  async watchInstanceFiles(instanceId: string): Promise<boolean> {
    try {
      return await call<boolean>("watch_instance_files", { instanceId });
    } catch (err) {
      console.error("Failed to watch instance files:", err);
      return false;
    }
  },

  unwatchInstanceFiles: () => call<void>("unwatch_instance_files").catch(() => {}),

  /** Folders of the instances directory that have no config of ours, with whether the user ignored them. */
  listUnconfiguredFolders: () => call<UnconfiguredFolder[]>("list_unconfigured_folders"),

  setUnconfiguredFolderIgnored: (name: string, ignored: boolean) => call<void>("set_unconfigured_folder_ignored", { name, ignored }),

  /** Scans and returns screenshots in the instance's screenshots directory. */
  listInstanceScreenshots: (instanceId: string) => call<ScreenshotFileInfo[]>("list_instance_screenshots", { instanceId }),

  /** Scans and returns detected system Java environments. */
  listSystemJavas: () => call<JavaInstallationDto[]>("list_system_javas"),

  /** Installed RAM in MB. */
  getSystemMemoryMb: () => call<number>("get_system_memory_mb"),

  /** Launches Minecraft for the instance, returning the process PID. Quick Play opens a world or server directly. */
  launchInstance: (
    instanceId: string,
    accountId?: string,
    accountName?: string,
    quickPlayType?: "singleplayer" | "multiplayer",
    quickPlayTarget?: string,
  ) =>
    call<number>("launch_instance", {
      instanceId,
      accountId: accountId || null,
      accountName: accountName || null,
      quickPlayType: quickPlayType || null,
      quickPlayTarget: quickPlayTarget || null,
    }),

  /** Force kills a running instance process tree. */
  /** Stops the running install of an instance; its launch then ends with `E_CANCELLED`. */
  cancelInstall: (instanceId: string) => call<void>("cancel_install", { instanceId }),

  killInstance: (instanceId: string) => call<void>("kill_instance", { instanceId }),

  /** The running status of an instance if active. */
  getInstanceRunningStatus: (instanceId: string) =>
    call<{ pid: number; instance_id: string; accountId?: string; accountName?: string } | null>("get_instance_running_status", { instanceId }),

  /** All actively running instances across the launcher. */
  getRunningInstances: () =>
    call<Array<{ pid: number; instance_id: string; accountId?: string; accountName?: string }>>("get_running_instances"),

  /** Updates an instance's settings and immediately persists to focusite-instance.json. */
  updateInstanceSettings: (
    instanceId: string,
    settings: {
      minMemoryMb?: number;
      maxMemoryMb?: number;
      javaPath?: string | null;
      jvmArgs?: string[];
      showLogOnLaunch?: boolean;
      /** Both 0 clears the stored size. */
      windowWidth?: number;
      windowHeight?: number;
      group?: string;
      customJvmArgs?: string[];
      environmentVars?: Record<string, string>;
      customGameArgs?: string[];
      /** Empty clears it. */
      description?: string;
    },
  ) =>
    call<MinecraftInstance>("update_instance_settings", {
      instanceId,
      minMemoryMb: settings.minMemoryMb ?? null,
      maxMemoryMb: settings.maxMemoryMb ?? null,
      // null leaves it as is; "" clears the stored choice.
      javaPath: settings.javaPath !== undefined ? (settings.javaPath === null ? "" : settings.javaPath) : null,
      jvmArgs: settings.jvmArgs ?? null,
      showLogOnLaunch: settings.showLogOnLaunch ?? null,
      windowWidth: settings.windowWidth ?? null,
      windowHeight: settings.windowHeight ?? null,
      group: settings.group !== undefined ? settings.group : null,
      customJvmArgs: settings.customJvmArgs ?? null,
      environmentVars: settings.environmentVars ?? null,
      customGameArgs: settings.customGameArgs ?? null,
      description: settings.description ?? null,
    }),

  /** Duplicates an existing instance. */
  duplicateInstance: (sourceId: string, newName: string) => call<MinecraftInstance>("duplicate_instance", { sourceId, newName }),

  /** Lists coremods in minecraft/coremods/ for Minecraft 1.2.5 ~ 1.5.2 Forge instances. */
  listInstanceCoremods: (instanceId: string) => call<ModFileInfo[]>("list_instance_coremods", { instanceId }),

  /** Toggles coremod state between .jar and .jar.disabled. */
  toggleCoremodState: (instanceId: string, filename: string, enabled: boolean) => call<void>("toggle_coremod_state", { instanceId, filename, enabled }),

  /** Scans and returns resourcepacks or texturepacks based on instance capabilities. */
  listInstanceResourcepacks: (instanceId: string) => call<PackFileInfo[]>("list_instance_resourcepacks", { instanceId }),

  /** Scans and returns shaderpacks in minecraft/shaderpacks/. */
  listInstanceShaderpacks: (instanceId: string) => call<PackFileInfo[]>("list_instance_shaderpacks", { instanceId }),

  /** The in-memory buffered logs for an instance. */
  getInstanceLogBuffer: (instanceId: string) => call<InstanceLogEvent[]>("get_instance_log_buffer", { instanceId }),

  /** Sets the instance icon from a local image file (PNG/JPG/WebP/ICO/GIF). */
  setInstanceIconFromFile: (instanceId: string, sourceImagePath: string) =>
    call<MinecraftInstance>("set_instance_icon_from_file", { instanceId, sourceImagePath }),

  setInstanceBackground: (instanceId: string, sourcePath: string) => call<MinecraftInstance>("set_instance_background", { instanceId, sourcePath }),

  resetInstanceBackground: (instanceId: string) => call<MinecraftInstance>("reset_instance_background", { instanceId }),

  /** Resets the instance icon back to default. */
  resetInstanceIcon: (instanceId: string) => call<MinecraftInstance>("reset_instance_icon", { instanceId }),

  /** One instance by its ID. */
  async getInstance(instanceId: string): Promise<MinecraftInstance | null> {
    const instances = await instanceService.listInstances();
    return instances.find((i) => i.id === instanceId) ?? null;
  },

  /** Worlds parsed from level.dat in saves/. */
  listInstanceWorlds: (instanceId: string) => call<WorldSummary[]>("list_instance_worlds_cmd", { instanceId }),

  /** Renames a Minecraft world's level name. */
  renameInstanceWorld: (instanceId: string, folderName: string, newName: string) =>
    call<void>("rename_instance_world_cmd", { instanceId, folderName, newName }),

  openInstanceLogWindow: (instanceId: string) => call<void>("open_instance_log_window", { instanceId }),

  listInstanceLogFiles: (instanceId: string) => call<LogFileEntry[]>("list_instance_log_files", { instanceId }),

  readInstanceLogFile: (instanceId: string, kind: LogFileEntry["kind"], name: string) =>
    call<string>("read_instance_log_file", { instanceId, kind, name }),

  listWorldDatapacks: (instanceId: string, folderName: string) => call<DatapackEntry[]>("list_world_datapacks_cmd", { instanceId, folderName }),

  deleteWorldDatapack: (instanceId: string, folderName: string, packName: string) =>
    call<void>("delete_world_datapack_cmd", { instanceId, folderName, packName }),

  openWorldDatapacksDir: (instanceId: string, folderName: string) => call<void>("open_world_datapacks_dir_cmd", { instanceId, folderName }),

  /** Deletes a world save folder. */
  deleteInstanceWorld: (instanceId: string, folderName: string) => call<void>("delete_instance_world_cmd", { instanceId, folderName }),

  /** A file path for the backup of a world, in a launcher folder outside the world (the save dialog starts there). */
  worldBackupDefaultPath: (instanceId: string, worldName: string) =>
    call<string>("world_backup_default_path", { instanceId, worldName }),

  /** Backs up a world into a zip file. */
  backupInstanceWorld: (instanceId: string, folderName: string, targetZipPath: string) =>
    call<void>("backup_instance_world_cmd", { instanceId, folderName, targetZipPath }),

  /** The server entries from servers.dat. */
  readInstanceServers: (instanceId: string) => call<ServerEntry[]>("read_instance_servers_cmd", { instanceId }),

  /** Saves the server entries back to servers.dat. */
  saveInstanceServers: (instanceId: string, servers: ServerEntry[]) => call<void>("save_instance_servers_cmd", { instanceId, servers }),

  /** Pings a Minecraft server using the TCP SLP protocol. */
  pingServer: (host: string, port?: number) => call<ServerPingResult>("ping_server_cmd", { host, port: port || null }),
};

//! Modpack import / instance export service communicating with Tauri IPC or simulating in development.

import { isDesktop, transport } from "./transport";

export interface MissingModItem {
  projectId: number;
  fileId: number;
  name: string;
  fileName: string;
  webUrl: string;
  /** Exact path inside the minecraft folder (set for .mrpack files). */
  relPath?: string;
}

export interface ModpackImportResult {
  instanceId: string;
  instanceName: string;
  version: string;
  loader: string;
  missingMods: MissingModItem[];
  isCompleted: boolean;
  /** What was carried over besides the files, e.g. `jvm`, `memory`, `icon`, `background`. */
  imported: string[];
  /** Archive entries left out because they would have been written outside the instance. */
  skippedLinks?: number;
}

/** What a pack file or instance folder contains, known before the import starts. */
export interface PackInspection {
  format: "mrpack" | "curseforge" | "focusite" | "folder" | "unknown";
  name: string;
  version: string;
  loader: string;
  loaderVersion?: string | null;
  fileCount: number;
  /** Estimated disk space the import needs, in bytes. */
  sizeBytes: number;
  missingCurseforgeKey: boolean;
  /** Folder the instance would be created in; differs from `name` when that name is taken. */
  folderName: string;
  imported: string[];
  /** Above 1 GiB: not opened, and the import needs the user's confirmation. */
  large?: boolean;
}

/** A file in the Downloads folder that fits one missing file. */
export interface DownloadMatch {
  /** Position in the list that was sent. */
  index: number;
  sourcePath: string;
  sourceName: string;
  /** Content matched the pack's hash; false means only the file name matched. */
  verified: boolean;
}

/** Progress of a running import or export. */
export interface JobProgress {
  jobId: string;
  step: string;
  message: string;
  current: number;
  total: number;
  speedBytesPerSec: number;
  /** Attempt number while a file is being retried. */
  retry?: number | null;
  /** Progress per file kind while files are fetched. */
  groups?: { key: string; done: number; total: number }[];
}

export interface ExportEntry {
  name: string;
  /** Path below the game folder, `/`-separated. */
  path: string;
  isDir: boolean;
  /** Whether the folder can be opened to pick what is inside it. */
  expandable: boolean;
  sizeBytes: number;
  defaultIncluded: boolean;
  /** A symlink or junction: never exported. */
  isLink: boolean;
}

export const IMPORT_PROGRESS_EVENT = "modpack-import-progress";
export const EXPORT_PROGRESS_EVENT = "instance-export-progress";

export const newJobId = (): string => crypto.randomUUID();

/** Delivers the progress events of one job; resolves to the function that stops listening. */
export function listenJobProgress(
  event: string,
  jobId: string,
  onProgress: (p: JobProgress) => void,
): Promise<() => void> {
  return transport.listen<JobProgress>(event, (p) => {
    if (p.jobId === jobId) onProgress(p);
  });
}

const { call } = transport;

export const modpackService = {
  importModpack: (packPath: string, customName?: string, importId?: string, allowLarge?: boolean) =>
    call<ModpackImportResult>("import_modpack", {
      packPath,
      customName: customName || null,
      importId: importId ?? null,
      allowLarge: allowLarge ?? null,
    }),

  /** Downloads the chosen release of a Modrinth modpack project and imports it. */
  importModrinthModpack: (
    projectId: string,
    customName?: string,
    versionId?: string,
    importId?: string,
    /** The project's icon, used when the pack file has none. */
    iconUrl?: string,
  ) =>
    call<ModpackImportResult>("import_modrinth_modpack", {
      projectId,
      customName: customName || null,
      versionId: versionId || null,
      importId: importId ?? null,
      iconUrl: iconUrl || null,
    }),

  /** Reads a pack file or instance folder without importing it. */
  inspectModpackFile: (packPath: string, customName?: string) =>
    call<PackInspection>("inspect_modpack_file", { packPath, customName: customName || null }),

  /** Stops a running import or export; unknown ids are ignored. */
  cancelJob: (jobId: string) => call<void>("cancel_job", { jobId }),

  /** Tries the files an import could not fetch again; resolves to the ones that still fail. */
  retryPackDownloads: (instanceId: string, importId?: string) =>
    call<MissingModItem[]>("retry_pack_downloads", { instanceId, importId: importId ?? null }),

  rescanMissingMods: (instanceId: string, missingMods: MissingModItem[]) =>
    call<MissingModItem[]>("rescan_instance_missing_mods", { instanceId, missingMods }),

  /** Whether imports can use a CurseForge key from any source (saved, environment or build). */
  curseforgeKeyConfigured: () => call<boolean>("curseforge_key_configured"),

  /** Looks for the missing files in the Downloads folder (hash first, file name otherwise). */
  findMissingInDownloads: (instanceId: string, missingMods: MissingModItem[]) =>
    call<DownloadMatch[]>("find_missing_in_downloads", { instanceId, missingMods }),

  /** Copies the confirmed Downloads files into the instance; resolves to how many were copied. */
  adoptDownloadedFiles: (instanceId: string, files: { item: MissingModItem; sourcePath: string }[]) =>
    call<number>("adopt_downloaded_files", { instanceId, files }),

  async openExternalUrls(urls: string[]): Promise<void> {
    if (isDesktop()) {
      await call("open_external_urls", { urls });
    } else {
      for (const url of urls) {
        window.open(url, "_blank");
      }
    }
  },

  /** Lists a folder of the game directory (`subPath` empty = the top level). */
  listExportEntries: (instanceId: string, subPath?: string) =>
    call<ExportEntry[]>("list_export_entries", { instanceId, subPath: subPath ?? null }),

  /** Packs an instance into a `.zip`; resolves to the written path. */
  exportInstance: (instanceId: string, destPath: string, include: string[], exportId?: string) =>
    call<string>("export_instance", {
      instanceId,
      destPath,
      options: { include },
      exportId: exportId ?? null,
    }),
};

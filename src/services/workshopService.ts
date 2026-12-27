import { transport } from "./transport";
import { toast } from "@/lib/toast";
import { toUserMessage } from "@/lib/errorMessage";
import { currentLanguage, dictionaries } from "@/i18n/language";

export interface WorkshopProjectSummary {
  id: string;
  slug: string;
  title: string;
  description: string;
  icon_url?: string;
  author: string;
  downloads: number;
  follows: number;
  project_type: string;
  categories: string[];
}

export interface WorkshopSearchFilters {
  categories: string[];
  environment?: "client" | "server";
  sort?: "relevance" | "downloads" | "follows" | "newest" | "updated";
}

export interface WorkshopCategory {
  name: string;
  header: string;
}

export interface WorkshopProjectDetail {
  id: string;
  slug: string;
  title: string;
  description: string;
  body: string;
  icon_url?: string;
  downloads: number;
  follows: number;
  categories: string[];
  client_side: string;
  server_side: string;
  license?: string;
  updated: string;
}

export interface WorkshopVersionItem {
  id: string;
  project_id: string;
  name: string;
  version_number: string;
  game_versions: string[];
  loaders: string[];
  filename: string;
  size: number;
  version_type: "release" | "beta" | "alpha";
  date_published: string;
}

export interface InstallPlanItem {
  project_id: string;
  version_id: string;
  name: string;
  filename: string;
  download_url: string;
  sha1: string;
  size: u64Number;
  is_primary: boolean;
  is_required_dep: boolean;
  is_optional_dep: boolean;
  already_installed: boolean;
  installed_disabled?: boolean;
}

type u64Number = number;

export interface InstallPlan {
  primary_items: InstallPlanItem[];
  required_dependencies: InstallPlanItem[];
  optional_dependencies: InstallPlanItem[];
  conflict_warnings: string[];
  total_download_size: number;
}

export interface MigrationUpdateItem {
  original_filename: string;
  mod_name: string;
  new_filename: string;
  download_url: string;
  sha1: string;
  size: number;
}

export interface MigrationPlan {
  current_version: string;
  current_loader: string;
  target_version: string;
  target_loader: string;
  upgradable: MigrationUpdateItem[];
  incompatible: string[];
  compatible_unchanged: string[];
}

export interface ModUpdateItem {
  original_filename: string;
  mod_name: string;
  new_filename: string;
  project_id: string;
  version_id: string;
  version_number: string;
  version_type: string;
  current_sha1: string;
}

export interface ModUpdateCheck {
  updates: ModUpdateItem[];
  /** Files that could not be checked: unreadable, or unknown to Modrinth. */
  unchecked: string[];
}

export interface InstalledVersion {
  projectId: string;
  versionId: string;
  versionNumber: string;
  sha1: string;
}

/** Event of the file counts; a call reports under the `jobId` it was given. */
export const WORKSHOP_PROGRESS_EVENT = "workshop-progress";

export const workshopService = {
  /** `world` is the world folder a data pack goes into. */
  async openWorkshopWindow(instanceId: string, projectType: "mod" | "resourcepack" | "shader" | "datapack", world?: string): Promise<void> {
    try {
      await transport.call("open_instance_workshop_window", { instanceId, projectType, world: world ?? null });
    } catch (err) {
      console.error("open_instance_workshop_window failed:", err);
      toast(toUserMessage(err, dictionaries[currentLanguage()].errorCodes.E_WORKSHOP_WINDOW_FAILED), "error");
    }
  },

  async searchProjects(
    query: string,
    projectType: string,
    gameVersion?: string,
    loader?: string,
    offset: number = 0,
    limit: number = 20,
    filters?: WorkshopSearchFilters
  ): Promise<WorkshopProjectSummary[]> {
    return await transport.call<WorkshopProjectSummary[]>("workshop_search_projects", {
      query,
      projectType,
      gameVersion,
      loader,
      filters,
      offset,
      limit,
    });
  },

  async listCategories(projectType: string): Promise<WorkshopCategory[]> {
    return await transport.call<WorkshopCategory[]>("workshop_list_categories", { projectType });
  },

  async getProject(projectId: string): Promise<WorkshopProjectDetail> {
    return await transport.call<WorkshopProjectDetail>("workshop_get_project", { projectId });
  },

  async listVersions(
    projectId: string,
    gameVersion?: string,
    loader?: string
  ): Promise<WorkshopVersionItem[]> {
    return await transport.call<WorkshopVersionItem[]>("workshop_list_versions", {
      projectId,
      gameVersion,
      loader,
    });
  },

  async resolveInstallPlan(
    instanceId: string,
    selectedItems: [string, string][]
  ): Promise<InstallPlan> {
    return await transport.call<InstallPlan>("workshop_resolve_install_plan", {
      instanceId,
      selectedItems,
    });
  },

  async executeInstallPlan(
    instanceId: string,
    projectType: string,
    itemsToDownload: InstallPlanItem[],
    world?: string,
    jobId?: string,
  ): Promise<number> {
    return await transport.call<number>("workshop_execute_install_plan", {
      instanceId,
      projectType,
      itemsToDownload,
      world: world ?? null,
      jobId,
    });
  },

  async planStackMigration(
    instanceId: string,
    targetVersion: string,
    targetLoader: string
  ): Promise<MigrationPlan> {
    return await transport.call<MigrationPlan>("instance_plan_stack_migration", {
      instanceId,
      targetVersion,
      targetLoader,
    });
  },

  async executeStackMigration(
    instanceId: string,
    targetVersion: string,
    targetLoader: string,
    targetLoaderVersion: string | null,
    plan: MigrationPlan,
    jobId?: string,
  ): Promise<unknown> {
    return await transport.call("instance_execute_stack_migration", {
      instanceId,
      targetVersion,
      targetLoader,
      targetLoaderVersion,
      // Rust names this argument `_untrusted_plan`, which Tauri exposes as `untrustedPlan`.
      untrustedPlan: plan,
      jobId,
    });
  },

  /** Mods among `filenames` that have a newer file for the instance's Minecraft version and loader. */
  async checkModUpdates(instanceId: string, filenames: string[]): Promise<ModUpdateCheck> {
    return await transport.call<ModUpdateCheck>("instance_check_mod_updates", { instanceId, filenames });
  },

  /** Which Modrinth version an installed file is; rejects with `E_MOD_SOURCE_UNKNOWN` when Modrinth has none. */
  async lookupModByFile(instanceId: string, folder: "mods" | "coremods", filename: string): Promise<InstalledVersion> {
    return await transport.call<InstalledVersion>("mod_lookup_by_file", { instanceId, folder, filename });
  },

  /** `sha1` is the one `lookupModByFile` returned, so a file changed since then is left alone. */
  async replaceModVersion(instanceId: string, folder: "mods" | "coremods", filename: string, versionId: string, sha1: string, jobId?: string): Promise<void> {
    await transport.call("mod_replace_version", { instanceId, folder, filename, versionId, sha1, jobId });
  },

  /** Replaces the named mods with the confirmed versions; `failed` names the files left as they were. */
  async applyModUpdates(instanceId: string, updates: ModUpdateItem[], jobId?: string): Promise<{ replaced: number; failed: string[] }> {
    const items = updates.map((u) => ({ filename: u.original_filename, versionId: u.version_id, sha1: u.current_sha1 }));
    return await transport.call("instance_apply_mod_updates", { instanceId, items, jobId });
  },
};

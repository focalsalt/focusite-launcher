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
}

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
  ): Promise<number> {
    return await transport.call<number>("workshop_execute_install_plan", {
      instanceId,
      projectType,
      itemsToDownload,
      world: world ?? null,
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
    plan: MigrationPlan
  ): Promise<unknown> {
    return await transport.call("instance_execute_stack_migration", {
      instanceId,
      targetVersion,
      targetLoader,
      targetLoaderVersion,
      // Rust names this argument `_untrusted_plan`, which Tauri exposes as `untrustedPlan`.
      untrustedPlan: plan,
    });
  },

  /** Mods among `filenames` that have a newer file for the instance's Minecraft version and loader. */
  async checkModUpdates(instanceId: string, filenames: string[]): Promise<ModUpdateItem[]> {
    return await transport.call<ModUpdateItem[]>("instance_check_mod_updates", { instanceId, filenames });
  },

  /** Replaces the named mods with their newer files; returns how many were replaced. */
  async applyModUpdates(instanceId: string, filenames: string[]): Promise<number> {
    return await transport.call<number>("instance_apply_mod_updates", { instanceId, filenames });
  },
};

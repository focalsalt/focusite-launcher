import type { InstallPlan, WorkshopVersionItem } from "@/services/workshopService";

/** The version preselected when changing a mod: the newest release, else the newest beta, else the newest alpha. */
export function pickDefaultVersion(versions: WorkshopVersionItem[]): WorkshopVersionItem | undefined {
  const newestFirst = [...versions].sort((a, b) => Date.parse(b.date_published) - Date.parse(a.date_published));
  for (const type of ["release", "beta", "alpha"] as const) {
    const found = newestFirst.find((v) => v.version_type === type);
    if (found) return found;
  }
  return newestFirst[0];
}

/** What a version change has to tell the user about required dependencies before going ahead. */
export function pendingDependencies(plan: InstallPlan) {
  return {
    missing: plan.required_dependencies.filter((d) => !d.already_installed),
    disabled: plan.required_dependencies.filter((d) => d.already_installed && d.installed_disabled),
    warnings: plan.conflict_warnings,
  };
}

/** Localised label when `labels` has one. "adventure" -> "Adventure", "worldgen-biomes" -> "Worldgen biomes" */
export function formatCategory(name: string, labels?: Record<string, string>): string {
  if (labels?.[name]) return labels[name];
  const s = name.replace(/[-_]/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

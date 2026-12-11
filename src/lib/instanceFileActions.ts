/** The kinds of file lists on the instance page that can be switched on and off or deleted. */
export type FileKind = "mods" | "coremods" | "resourcepacks" | "shaderpacks";

interface Toggleable {
  filename: string;
  enabled?: boolean;
  isDirectory?: boolean;
}

/** Filenames that need switching: listed, not already in the wanted state, and not folder packs (those cannot be switched). */
export function pickToggleTargets(list: readonly Toggleable[], filenames: readonly string[], enabled: boolean): string[] {
  return filenames.filter((f) => {
    const entry = list.find((m) => m.filename === f);
    return !!entry && entry.enabled !== enabled && !entry.isDirectory;
  });
}

/** The list with one entry shown in its new state before the disk confirms it. */
export function withEnabled<T extends Toggleable>(list: readonly T[], filename: string, enabled: boolean): T[] {
  return list.map((m) => (m.filename === filename ? { ...m, enabled } : m));
}

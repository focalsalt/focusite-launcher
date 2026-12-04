import type { ModSideInfo } from "@/services/instanceService.ts";

/** Enabling or disabling a mod renames it, so labels are matched without the `.disabled` suffix. */
export const baseName = (filename: string) => filename.replace(/\.disabled$/, "");

/** A copy of `prev` with the batch applied; entries the batch does not mention keep their object. */
export function mergeModInfo(prev: ReadonlyMap<string, ModSideInfo>, batch: ModSideInfo[]): Map<string, ModSideInfo> {
  const next = new Map(prev);
  for (const info of batch) next.set(baseName(info.filename), info);
  return next;
}

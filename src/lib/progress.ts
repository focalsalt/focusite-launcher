import { formatBytes } from "./formatBytes.ts";

/** Percentage 0–100, or `null` when it cannot be known (show an indeterminate bar). */
export function progressPercent(current: number, total: number): number | null {
  if (!Number.isFinite(current) || !Number.isFinite(total) || total <= 0) return null;
  return Math.min(100, Math.max(0, (current / total) * 100));
}

/** e.g. `1.5 MB/s`, or `null` when there is no speed to show. */
export function formatSpeed(bytesPerSec: number): string | null {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return null;
  return `${formatBytes(bytesPerSec)}/s`;
}

/**
 * Time left as `m:ss` or `h:mm:ss`. Only for steps whose `current`/`total` are bytes: the speed is in bytes,
 * so for a count of files there is nothing to divide by.
 */
export function formatRemaining(current: number, total: number, bytesPerSec: number, isBytes: boolean): string | null {
  const percent = progressPercent(current, total);
  if (!isBytes || percent === null || percent >= 100 || !formatSpeed(bytesPerSec)) return null;
  const seconds = Math.ceil((total - Math.max(0, current)) / bytesPerSec);
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const ss = String(seconds % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** Instance provisioning steps and the key of each stage name under `t.install`. */
export const STAGE_LABELS = {
  manifest: "stepManifest",
  client_jar: "stepClient",
  libraries: "stepLibraries",
  assets: "stepAssets",
  java: "stepJava",
  loader: "stepLoader",
} as const;

/** The stage name for `step`, or `fallback` (the backend message) for a step without one. */
export function stageLabel(step: string, names: Record<(typeof STAGE_LABELS)[keyof typeof STAGE_LABELS], string>, fallback: string): string {
  return Object.hasOwn(STAGE_LABELS, step) ? names[STAGE_LABELS[step as keyof typeof STAGE_LABELS]] : fallback;
}

export interface InstanceProvisionProgress {
  instance_id: string;
  step: "manifest" | "client_jar" | "libraries" | "assets" | "java" | "loader" | "done" | "error";
  message: string;
  current: number;
  total: number;
  percentage: number;
  speed_bytes_per_sec: number;
}

/** One instance being installed. `seen` holds the steps that actually ran, in order. */
export interface Install {
  progress: InstanceProvisionProgress;
  seen: string[];
}

/** Applies one backend report: `error` drops the instance, a report after `done` starts a new run. */
export function recordInstall(installs: Record<string, Install>, progress: InstanceProvisionProgress): Record<string, Install> {
  const { instance_id: id, step } = progress;
  const next = { ...installs };
  if (step === "error") {
    delete next[id];
    return next;
  }
  const prev = next[id]?.progress.step === "done" ? undefined : next[id];
  let seen = prev?.seen ?? (step === "done" ? next[id]?.seen ?? [] : []);
  if (step !== "done" && seen[seen.length - 1] !== step) seen = [...seen.filter((s) => s !== step), step];
  next[id] = { progress, seen };
  return next;
}

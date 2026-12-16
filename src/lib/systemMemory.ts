export const RAM_MIN = 1024;
/** Used until the real value arrives, and where it cannot be read (plain browser). */
export const RAM_FALLBACK_MAX = 16384;

/** Largest max heap worth offering: installed RAM less 2 GB for the system, in 512 MB steps. */
export function ramLimit(totalMb: number): number {
  return Math.max(RAM_MIN, Math.floor((totalMb - 2048) / 512) * 512);
}

/** Slider labels: the fixed marks that fit, plus the top. */
export function ramTicks(max: number, marks = [RAM_MIN, 4096, 8192]): number[] {
  return [...marks.filter((v) => v < max), max];
}

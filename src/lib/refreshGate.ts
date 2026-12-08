/**
 * Returns a trigger that runs `run` one at a time. Triggers that arrive while a run is in flight collapse into
 * a single extra run afterwards, so a burst of file events never piles up requests and the last change is
 * still read.
 */
export function createRefreshGate(run: () => Promise<void>): () => void {
  let running = false;
  let dirty = false;
  return () => {
    if (running) {
      dirty = true;
      return;
    }
    running = true;
    void (async () => {
      try {
        do {
          dirty = false;
          await run();
        } while (dirty);
      } catch (err) {
        console.error("Refresh failed:", err);
      } finally {
        running = false;
      }
    })();
  };
}

/**
 * `prev` with `changes` applied, keeping the same object (and the same value for every key) when nothing
 * differs, so a refresh that found nothing new does not re-render the page.
 */
export function mergeChanged<T extends object>(prev: T, changes: Partial<T>): T {
  let next = prev;
  for (const key of Object.keys(changes) as (keyof T)[]) {
    const value = changes[key] as T[keyof T];
    if (JSON.stringify(prev[key]) === JSON.stringify(value)) continue;
    if (next === prev) next = { ...prev };
    next[key] = value;
  }
  return next;
}

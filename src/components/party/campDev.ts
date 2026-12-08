/**
 * Dev-only controls for looking at the camp (dev builds only, so a release never reads them). In the browser console:
 *   campDev.biomes                  every biome that has a camp site
 *   campDev.show("desert", 1, 12)   biome, which of its sites (default 0) and hour of day (default 12), then reloads
 *   campDev.clear()                 back to the normal pick and the real clock
 * The date still comes from localStorage `focusite_camp_dev_date` (see campWorld.ts).
 */
import { CAMP_SITES, type CampSite } from "./campSites.ts";

const SITE_KEY = "focusite_camp_dev_site";
const HOUR_KEY = "focusite_camp_dev_hour";

const dev = (): boolean => !!import.meta.env?.DEV && typeof localStorage !== "undefined";

/** The site chosen with `campDev.show`, if any. */
export const devSite = (): CampSite | null => {
  if (!dev()) return null;
  const [biome, index = "0"] = (localStorage.getItem(SITE_KEY) ?? "").split(":");
  return CAMP_SITES.filter((s) => s.biome === biome)[Number(index)] ?? null;
};

/** `date` moved to the hour chosen with `campDev.show`, if any. */
export const devHour = (date: Date): Date => {
  if (!dev()) return date;
  const raw = localStorage.getItem(HOUR_KEY);
  const hour = raw === null ? NaN : Number(raw);
  if (Number.isNaN(hour)) return date;
  const out = new Date(date);
  out.setHours(Math.floor(hour), Math.round((hour % 1) * 60), 0, 0);
  return out;
};

if (dev() && typeof window !== "undefined") {
  Object.assign(window, {
    campDev: {
      biomes: [...new Set(CAMP_SITES.map((s) => s.biome))],
      show(biome: string, index = 0, hour = 12) {
        localStorage.setItem(SITE_KEY, `${biome}:${index}`);
        localStorage.setItem(HOUR_KEY, String(hour));
        location.reload();
      },
      clear() {
        localStorage.removeItem(SITE_KEY);
        localStorage.removeItem(HOUR_KEY);
        location.reload();
      },
    },
  });
}

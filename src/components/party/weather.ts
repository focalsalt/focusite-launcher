export type Weather = "clear" | "rain" | "snow" | "thunder";

/** WMO weather interpretation codes (as used by Open-Meteo) to Minecraft weather; fog and clouds stay clear. */
export const weatherFromWmo = (code: number): Weather => {
  if (code >= 95) return "thunder";
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "snow";
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return "rain";
  return "clear";
};

/** The code says what kind of weather; the measured precipitation (mm in the last interval) says whether it falls. */
export const weatherFromCurrent = (code: number, precipitation: unknown): Weather => {
  const weather = weatherFromWmo(code);
  if (weather === "thunder" || typeof precipitation !== "number") return weather;
  if (precipitation <= 0) return "clear";
  return weather === "clear" ? "rain" : weather;
};

const QUARTER_MS = 15 * 60_000;
/** The new values need a moment to appear after each quarter hour. */
const PUBLISH_DELAY_MS = 20_000;
const RETRY_MS = 60_000;

/** Whether to ask for the weather again: once per quarter hour (:00, :15, ...), retrying a minute after a failure. */
export const pollDue = (now: number, lastSuccess: number, lastAttempt: number): boolean => {
  const slot = (t: number) => Math.floor((t - PUBLISH_DELAY_MS) / QUARTER_MS);
  return slot(now) > slot(lastSuccess) && now - lastAttempt >= RETRY_MS;
};

/** What the camp shows for the sky: Minecraft weather plus how overcast it is (0 clear .. 1 fully clouded). */
export interface LocalSky {
  weather: Weather;
  cloud: number;
}

export const CLEAR_SKY: LocalSky = { weather: "clear", cloud: 0 };

/** Open-Meteo `cloud_cover` is a percentage; anything unusable counts as clear. */
export const cloudFromPercent = (percent: unknown): number =>
  typeof percent === "number" && Number.isFinite(percent) ? Math.min(1, Math.max(0, percent / 100)) : 0;

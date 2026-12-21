/** Which kind of camp today calls for (focal-docs/archive/plans/04-camp_seasons.md): lunar season, climate, latitude and holidays. */

export type Season = "spring" | "summer" | "autumn" | "winter";
export type CampCategory = Season | "halloween" | "desert" | "semiArid" | "equator";
export type Aridity = "desert" | "semiArid" | "none";

/** What is known about the camp's place; every field may be missing (no location, offline, first start). */
export interface CampClimate {
  lat?: number;
  /** Mean of the last 7 daily mean temperatures, in Celsius. */
  meanTemp?: number;
  aridity?: Aridity;
}

const lunarFormat = new Intl.DateTimeFormat("en-u-ca-chinese", { month: "numeric", day: "numeric" });

/** Lunar month 1..12 of the local date (a leap month counts as its number), moved half a year south of the equator. */
export const lunarMonth = (date: Date, lat = 0): number => {
  const month = parseInt(lunarFormat.formatToParts(date).find((p) => p.type === "month")!.value, 10);
  return lat < 0 ? ((month + 5) % 12) + 1 : month;
};

const SEASONS: Season[] = ["spring", "summer", "autumn", "winter"];

/** In a season's first lunar month the previous season stays while the weather still feels like it. */
const LINGERS: Record<number, (meanTemp: number) => boolean> = {
  1: (t) => t < 15,
  4: (t) => t < 24,
  7: (t) => t >= 27,
  10: (t) => t >= 18,
};

export const seasonOf = (date: Date, { lat, meanTemp }: CampClimate = {}): Season => {
  const month = lunarMonth(date, lat);
  const index = Math.floor((month - 1) / 3);
  const lingers = meanTemp !== undefined && LINGERS[month]?.(meanTemp);
  return SEASONS[lingers ? (index + 3) % 4 : index];
};

export const campCategory = (date: Date, climate: CampClimate = {}): CampCategory => {
  if (date.getMonth() === 9 && date.getDate() >= 25) return "halloween";
  if (climate.aridity === "desert" || climate.aridity === "semiArid") return climate.aridity;
  if (climate.lat !== undefined && Math.abs(climate.lat) <= 10) return "equator";
  return seasonOf(date, climate);
};

/** Late spring and early summer: lunar months 3 and 4. */
export const isFireflySeason = (date: Date, lat?: number): boolean => {
  const month = lunarMonth(date, lat);
  return month === 3 || month === 4;
};

export interface ClimateDay {
  /** 1..12 */
  month: number;
  /** mm */
  rain: number;
  /** Daily mean, in Celsius. */
  temp: number;
}

/** Koppen dry climates over a year of days: desert (BW) below half the threshold, semi-arid (BS) below it. */
export const aridityOf = (days: ClimateDay[], lat: number): Aridity => {
  const rain = days.reduce((sum, d) => sum + d.rain, 0);
  const temp = days.reduce((sum, d) => sum + d.temp, 0) / days.length;
  const summer = days.reduce((sum, d) => sum + ((d.month >= 4 && d.month <= 9) === lat >= 0 ? d.rain : 0), 0);
  const share = rain > 0 ? summer / rain : 0.5;
  const threshold = 20 * temp + (share >= 0.7 ? 280 : share <= 0.3 ? 0 : 140);
  return rain < threshold / 2 ? "desert" : rain < threshold ? "semiArid" : "none";
};

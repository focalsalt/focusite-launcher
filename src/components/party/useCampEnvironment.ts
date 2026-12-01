/**
 * Where the camp is and what the sky does there. One app-wide poller, so the weather stays current whatever page is
 * open; the location and climate are cached for the camp to read while it loads.
 */
import { useSyncExternalStore } from "react";
import { LOCATION_SETTING_EVENT, settingsService } from "@/services/settingsService";
import { aridityOf, type Aridity, type CampClimate } from "./campSeason";
import type { Location } from "./solar";
import { CLEAR_SKY, cloudFromPercent, pollDue, weatherFromCurrent, type LocalSky } from "./weather";

const LOCATION_KEY = "focusite_camp_location_v1";
const CLIMATE_KEY = "focusite_camp_climate_v1";
const CHECK_MS = 30_000;
const DAY_MS = 86_400_000;
const ARIDITY_MAX_AGE_MS = 30 * DAY_MS;

interface ClimateCache {
  lat: number;
  lon: number;
  meanTemp?: number;
  aridity?: Aridity;
  aridityAt?: number;
}

const read = <T>(key: string): T | null => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null") as T | null;
  } catch {
    return null;
  }
};

const write = (key: string, value: unknown) => {
  try {
    if (value) localStorage.setItem(key, JSON.stringify(value));
    else localStorage.removeItem(key);
  } catch {
    // storage unavailable: everything is just asked for again next time
  }
};

const cachedLocation = (): Location | null => {
  const c = read<Location>(LOCATION_KEY);
  return typeof c?.lat === "number" && typeof c?.lon === "number" ? { lat: c.lat, lon: c.lon } : null;
};

const climateAt = (at: Location): ClimateCache => {
  const c = read<ClimateCache>(CLIMATE_KEY);
  return c?.lat === at.lat && c.lon === at.lon ? c : { lat: at.lat, lon: at.lon };
};

/** What the cache knows about the camp's place right now. */
export const readCampClimate = (): CampClimate => {
  const location = cachedLocation();
  if (!location) return {};
  const { meanTemp, aridity } = climateAt(location);
  return { lat: location.lat, meanTemp, aridity };
};

let location: Location | null = null;
let sky: LocalSky = CLEAR_SKY;
let lastSuccess = 0;
let lastAttempt = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

const setLocation = (next: Location | null) => {
  if (location?.lat === next?.lat && location?.lon === next?.lon) return;
  location = next;
  sky = CLEAR_SKY;
  lastSuccess = lastAttempt = 0;
  emit();
  void poll();
};

const getJson = async (url: string) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`open-meteo: ${res.status}`);
  return res.json();
};

/** A year of daily rain and temperature decides whether this is dry land; asked about once a month. */
const refreshAridity = async (at: Location) => {
  const cached = climateAt(at);
  if (cached.aridityAt && Date.now() - cached.aridityAt < ARIDITY_MAX_AGE_MS) return;
  // The archive lags a few days behind today.
  const day = (daysAgo: number) => new Date(Date.now() - daysAgo * DAY_MS).toISOString().slice(0, 10);
  const { daily } = await getJson(
    `https://archive-api.open-meteo.com/v1/archive?latitude=${at.lat}&longitude=${at.lon}&start_date=${day(371)}&end_date=${day(7)}&daily=precipitation_sum,temperature_2m_mean&timezone=auto`,
  );
  const days = (daily.time as string[]).flatMap((time, i) => {
    const rain = daily.precipitation_sum[i];
    const temp = daily.temperature_2m_mean[i];
    return typeof rain === "number" && typeof temp === "number" ? [{ month: Number(time.slice(5, 7)), rain, temp }] : [];
  });
  if (days.length < 300) return;
  write(CLIMATE_KEY, { ...climateAt(at), aridity: aridityOf(days, at.lat), aridityAt: Date.now() });
};

/** The real weather, cloud cover and recent temperature (Open-Meteo). The last known sky stays while offline. */
const poll = async () => {
  const at = location;
  const now = Date.now();
  if (!at || !pollDue(now, lastSuccess, lastAttempt)) return;
  lastAttempt = now;
  try {
    const { current, daily } = await getJson(
      `https://api.open-meteo.com/v1/forecast?latitude=${at.lat}&longitude=${at.lon}&current=weather_code,cloud_cover,precipitation&daily=temperature_2m_mean&past_days=7&forecast_days=0&timezone=auto`,
    );
    if (location !== at || typeof current?.weather_code !== "number") return;
    lastSuccess = now;
    sky = { weather: weatherFromCurrent(current.weather_code, current.precipitation), cloud: cloudFromPercent(current.cloud_cover) };
    emit();
    const temps = ((daily?.temperature_2m_mean ?? []) as unknown[]).filter((t): t is number => typeof t === "number");
    if (temps.length) write(CLIMATE_KEY, { ...climateAt(at), meanTemp: temps.reduce((a, b) => a + b, 0) / temps.length });
    await refreshAridity(at);
  } catch {
    // offline: keep the last known sky
  }
};

const position = (): Promise<GeolocationPosition> =>
  new Promise((resolve, reject) => {
    if (!("geolocation" in navigator)) return reject(new Error("no geolocation"));
    navigator.geolocation.getCurrentPosition(resolve, reject, { maximumAge: 60 * 60_000, timeout: 20_000 });
  });

/**
 * Follows the setting `locationEnabled`: the OS is asked once it is on, and the last coarse position is cached so the
 * real sunrise and sunset still work offline. No location = vanilla timetable and a clear sky.
 */
const locate = async () => {
  const cfg = await settingsService.getSettings().catch(() => null);
  if (cfg?.locationEnabled !== true) {
    write(LOCATION_KEY, null);
    write(CLIMATE_KEY, null);
    setLocation(null);
    return;
  }
  const cached = cachedLocation();
  if (cached) setLocation(cached);
  try {
    const pos = await position();
    // Two decimals (about 1 km) is plenty for the sun and the weather and keeps the exact location off the request.
    const here = { lat: Number(pos.coords.latitude.toFixed(2)), lon: Number(pos.coords.longitude.toFixed(2)) };
    write(LOCATION_KEY, here);
    setLocation(here);
  } catch {
    // refused or unavailable: keep the cached position, if any
  }
};

/** Starts locating and polling for the lifetime of the main window; returns the stop function. */
export const startCampEnvironment = (): (() => void) => {
  void locate();
  window.addEventListener(LOCATION_SETTING_EVENT, locate);
  // A short check instead of one long timer, so a wake from sleep catches up at once.
  const timer = window.setInterval(() => void poll(), CHECK_MS);
  return () => {
    window.removeEventListener(LOCATION_SETTING_EVENT, locate);
    clearInterval(timer);
  };
};

export const useCampLocation = (): Location | null => useSyncExternalStore(subscribe, () => location);
export const useLocalSky = (): LocalSky => useSyncExternalStore(subscribe, () => sky);

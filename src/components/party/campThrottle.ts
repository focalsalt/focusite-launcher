// How often the camp may draw. Kept free of Three.js so the app shell can import it.
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

/** Frame spacing while another window has the focus. */
export const BACKGROUND_FRAME_MS = 100;

export interface CampActivity {
  /** The page is hidden or the window is minimized. */
  hidden: boolean;
  focused: boolean;
  gameRunning: boolean;
}

/** Minimum milliseconds between frames (0: every display refresh), or null to stop drawing. */
export const campFrameInterval = ({ hidden, focused, gameRunning }: CampActivity): number | null => {
  if (hidden || (gameRunning && !focused)) return null;
  return focused ? 0 : BACKGROUND_FRAME_MS;
};

let gameRunning = false;
let minimized = false;

export const setCampGameRunning = (value: boolean): void => {
  gameRunning = value;
};

/** Follows minimize and restore, which both resize the window; returns the stop function. */
export const watchCampWindow = (): (() => void) => {
  if (!isTauri()) return () => {};
  const window = getCurrentWindow();
  // The reported size of a minimized window is not zero on Windows, so ask the window itself.
  const unlisten = window.onResized(async () => {
    minimized = await window.isMinimized();
  });
  return () => void unlisten.then((stop) => stop()).catch(() => {});
};

export const currentCampFrameInterval = (): number | null =>
  campFrameInterval({ hidden: document.hidden || minimized, focused: document.hasFocus(), gameRunning });

/// <reference types="vite/client" />

/** True in `tauri build`, where the browser stand-in for the backend is left out of the bundle (see vite.config.ts). */
declare const __DESKTOP_ONLY__: boolean;

interface ImportMetaEnv {
  /** HTTPS address of the group signaling server, set in .env. */
  readonly VITE_SIGNALING_URL?: string;
}

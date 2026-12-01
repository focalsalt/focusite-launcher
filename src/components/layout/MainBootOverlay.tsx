import { DURATION, EASE } from "@/lib/motion";
import React from "react";
import { motion } from "motion/react";
import { useI18n } from "@/i18n";

/**
 * MainBootOverlay seamlessly bridges the visual gap between splash dismissal
 * and the first rasterized frame of the main 1280x720 workspace canvas.
 * Positioned right below the draggable WindowBar (top-9 / 36px) with z-50.
 */
export const MainBootOverlay: React.FC = () => {
  const { t } = useI18n();
  return (
    <motion.div
      key="main-boot-overlay"
      initial={{ opacity: 1 }}
      animate={{ opacity: 1 }}
      exit={{
        opacity: 0,
        scale: 1.012,
        transition: { duration: DURATION.slow, ease: EASE.enter },
      }}
      className="absolute inset-0 top-9 z-50 flex flex-col items-center justify-center bg-canvas select-none overflow-hidden"
      style={{
        background:
          "radial-gradient(circle at 50% 45%, color-mix(in srgb, var(--fc-primary) 18%, var(--fc-bg-canvas)) 0%, var(--fc-bg-canvas) 72%)",
      }}
      data-tauri-drag-region
    >
      <div
        className="relative z-10 flex flex-col items-center justify-center space-y-4"
        data-tauri-drag-region
      >
        <div
          data-tauri-drag-region
          className="relative flex items-center justify-center animate-pulse duration-1000"
        >
          <svg
            className="drop-shadow-[0_0_24px_color-mix(in_srgb,var(--fc-highlight)_45%,transparent)]"
            width="68"
            height="68"
            viewBox="0 0 512 512"
            fill="none"
          >
            <polygon points="256,72 416,164 256,256 96,164" fill="var(--fc-highlight)" />
            <polygon points="96,164 256,256 256,440 96,348" fill="var(--fc-primary)" />
            <polygon points="256,256 416,164 416,348 256,440" fill="var(--fc-primary-dark)" />
            <g
              stroke="#FFFFFF"
              strokeWidth="16"
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
            >
              <path d="M 216,216 L 216,196 L 236,196" />
              <path d="M 276,196 L 296,196 L 296,216" />
              <path d="M 216,296 L 216,316 L 236,316" />
              <path d="M 276,316 L 296,316 L 296,296" />
            </g>
            <polygon points="256,238 274,256 256,274 238,256" fill="#FFFFFF" />
          </svg>
        </div>

        <div
          className="text-center flex flex-col items-center"
          data-tauri-drag-region
        >
          <div
            data-tauri-drag-region
            className="text-base font-bold tracking-wide text-slate-100 drop-shadow"
          >
            Focusite Launcher
          </div>
          <div
            data-tauri-drag-region
            className="mt-2 flex items-center gap-2"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-brand-light shadow-[0_0_8px_color-mix(in_srgb,var(--fc-highlight)_90%,transparent)] animate-ping" />
            <span
              data-tauri-drag-region
              className="text-xs text-slate-400 tracking-wide"
            >
              {t.app.preparingWorkspace}
            </span>
          </div>
        </div>
      </div>
    </motion.div>
  );
};

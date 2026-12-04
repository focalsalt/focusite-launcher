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
          "radial-gradient(circle at 50% 44%, color-mix(in srgb, var(--fc-highlight) 14%, transparent) 0%, transparent 58%), radial-gradient(color-mix(in srgb, var(--fc-neutral-400) 10%, transparent) 1px, transparent 1px), var(--fc-bg-canvas)",
        backgroundSize: "100% 100%, 24px 24px, 100% 100%",
      }}
      data-tauri-drag-region
    >
      <div
        className="relative z-10 flex flex-col items-center justify-center"
        data-tauri-drag-region
      >
        <div
          data-tauri-drag-region
          className="relative flex h-28 w-28 items-center justify-center"
        >
          <div
            className="fc-boot-glow pointer-events-none absolute h-[100px] w-[100px] rounded-full blur-md"
            style={{
              background:
                "radial-gradient(circle, color-mix(in srgb, var(--fc-highlight) 36%, transparent) 0%, color-mix(in srgb, var(--fc-primary) 12%, transparent) 48%, transparent 72%)",
            }}
          />
          <svg
            className="fc-boot-loader relative z-10 h-[88px] w-[88px] overflow-visible drop-shadow-[0_10px_22px_rgba(0,0,0,0.45)]"
            viewBox="0 0 512 512"
            fill="none"
            aria-label="Focusite Launcher"
          >
            <defs>
              <linearGradient id="fc-boot-trace-grad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="color-mix(in srgb, var(--fc-highlight) 65%, white)" />
                <stop offset="50%" stopColor="var(--fc-highlight)" />
                <stop offset="100%" stopColor="#FFFFFF" />
              </linearGradient>
            </defs>

            <polygon
              className="fc-hex-ripple"
              points="256,72 416,164 416,348 256,440 96,348 96,164"
              stroke="var(--fc-highlight)"
              strokeWidth="6"
              strokeLinejoin="round"
              fill="none"
            />

            <polygon className="fc-face-top" points="256,72 416,164 256,256 96,164" fill="var(--fc-highlight)" />
            <polygon className="fc-face-left" points="96,164 256,256 256,440 96,348" fill="var(--fc-primary)" />
            <polygon className="fc-face-right" points="256,256 416,164 416,348 256,440" fill="var(--fc-primary-dark)" />

            <path
              className="fc-seam"
              d="M 96,164 L 256,256 L 416,164 M 256,256 L 256,440"
              stroke="#FFFFFF"
              strokeWidth="3"
              strokeLinecap="round"
              fill="none"
            />

            <path
              className="fc-hex-trace"
              pathLength={100}
              d="M 256,72 L 416,164 L 416,348 L 256,440 L 96,348 L 96,164 Z"
              stroke="url(#fc-boot-trace-grad)"
              strokeWidth="8"
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
            />

            <g
              stroke="#FFFFFF"
              strokeWidth="16"
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
            >
              <path className="fc-reticle-tl" d="M 216,216 L 216,196 L 236,196" />
              <path className="fc-reticle-tr" d="M 276,196 L 296,196 L 296,216" />
              <path className="fc-reticle-bl" d="M 216,296 L 216,316 L 236,316" />
              <path className="fc-reticle-br" d="M 276,316 L 296,316 L 296,296" />
            </g>
            <polygon className="fc-core" points="256,238 274,256 256,274 238,256" fill="#FFFFFF" />
          </svg>
        </div>

        <div
          className="mt-3.5 flex flex-col items-center text-center"
          data-tauri-drag-region
        >
          <div
            data-tauri-drag-region
            className="text-base font-bold tracking-[0.06em] text-slate-100 drop-shadow"
          >
            Focusite Launcher
          </div>
          <div
            data-tauri-drag-region
            className="mt-3 h-[2px] w-[148px] overflow-hidden rounded-full bg-slate-400/15"
          >
            <div
              className="fc-boot-progress-beam h-full w-[42%] rounded-full"
              style={{
                background:
                  "linear-gradient(90deg, transparent, var(--fc-highlight) 55%, color-mix(in srgb, var(--fc-highlight) 35%, white) 100%)",
                boxShadow: "0 0 10px color-mix(in srgb, var(--fc-highlight) 75%, transparent)",
              }}
            />
          </div>
          <span
            data-tauri-drag-region
            className="mt-2.5 text-xs tracking-[0.03em] text-slate-400"
          >
            {t.app.preparingWorkspace}
          </span>
        </div>
      </div>
    </motion.div>
  );
};

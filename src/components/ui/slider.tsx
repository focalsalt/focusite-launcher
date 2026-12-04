import * as React from "react";
import { cn } from "@/lib/utils";

interface SliderProps {
  value: number;
  min: number;
  max: number;
  step?: number;
  /** Fires on every move while dragging. */
  onChange: (value: number) => void;
  /** Fires once the pointer or key is released, with the final value. */
  onCommit?: (value: number) => void;
  className?: string;
  disabled?: boolean;
}

export const Slider = React.forwardRef<HTMLDivElement, SliderProps>(
  ({ value, min, max, step = 1, onChange, onCommit, className, disabled = false }, ref) => {
    const percentage = Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100));
    const commit = (e: React.SyntheticEvent<HTMLInputElement>) => onCommit?.(Number(e.currentTarget.value));

    return (
      <div
        ref={ref}
        className={cn(
          "relative flex w-full touch-none select-none items-center py-2",
          disabled && "opacity-50 pointer-events-none",
          className
        )}
      >
        {/* The native range input keeps half a thumb (8px) of room at each end, so the visuals are inset the same. */}
        <div className="relative mx-2 h-2 grow rounded-full bg-white/10">
          <div className="h-full overflow-hidden rounded-full">
            <div className="h-full bg-gradient-to-r from-brand to-brand-light" style={{ width: `${percentage}%` }} />
          </div>
          <div
            className="pointer-events-none absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-on-solid bg-brand-light shadow-md shadow-brand/50"
            style={{ left: `${percentage}%` }}
          />
        </div>
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(Number(e.target.value))}
          onPointerUp={commit}
          onKeyUp={commit}
          className="absolute inset-0 h-full w-full opacity-0 cursor-pointer"
        />
      </div>
    );
  }
);

Slider.displayName = "Slider";

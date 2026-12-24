import { DURATION } from "@/lib/motion";
import * as React from "react";
import { Check } from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { cn } from "@/lib/utils";

export interface CheckboxProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  className?: string;
  id?: string;
  tabIndex?: number;
}

export const Checkbox = React.forwardRef<HTMLButtonElement, CheckboxProps>(
  ({ checked, onCheckedChange, disabled = false, className, id, tabIndex }, ref) => {
    return (
      <button
        ref={ref}
        id={id}
        tabIndex={tabIndex}
        type="button"
        role="checkbox"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onCheckedChange(!checked)}
        className={cn(
          "peer relative after:absolute after:-inset-[5px] h-4 w-4 shrink-0 rounded border border-white/20 transition-all disabled:cursor-not-allowed disabled:opacity-50 flex items-center justify-center",
          checked
            ? "bg-brand border-brand-light text-on-solid shadow-sm shadow-brand/30"
            : "bg-white/5 hover:bg-white/10 text-transparent",
          className
        )}
      >
        <AnimatePresence>
          {checked && (
            <motion.div
              initial={{ scale: 0, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0, opacity: 0 }}
              transition={{ duration: DURATION.fast }}
            >
              <Check className="h-3 w-3 stroke-[2.5]" />
            </motion.div>
          )}
        </AnimatePresence>
      </button>
    );
  }
);

Checkbox.displayName = "Checkbox";

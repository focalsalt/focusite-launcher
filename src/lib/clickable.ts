import type { KeyboardEvent } from "react";

/** Makes a non-button element act as one for the mouse and the keyboard. */
export const clickable = (activate: () => void) => ({
  role: "button",
  tabIndex: 0,
  onClick: activate,
  onKeyDown: (e: KeyboardEvent) => {
    // Keys from controls inside bubble up here; only the element itself reacts.
    if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ") || e.repeat) return;
    e.preventDefault();
    activate();
  },
});

/** Elements where the browser's own menu (paste, spell check) is still useful. */
const EDITABLE = 'input:not([type="button"]):not([type="submit"]):not([type="checkbox"]):not([type="radio"]), textarea, [contenteditable]:not([contenteditable="false"])';

/**
 * In a release build, hides the webview's own right-click menu (reload, inspect, ...) everywhere except text fields.
 * Pages that have their own menu call `preventDefault` themselves, so this only catches what is left. Development
 * builds keep the native menu for "Inspect".
 */
export function hideNativeContextMenu(): void {
  if (!import.meta.env.PROD) return;
  document.addEventListener("contextmenu", (e) => {
    if (e.defaultPrevented) return;
    const target = e.target;
    if (target instanceof Element && target.closest(EDITABLE)) return;
    e.preventDefault();
  });
}

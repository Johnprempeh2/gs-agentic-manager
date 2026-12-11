/**
 * How any screen opens the keyboard shortcuts sheet. Lives apart from the sheet
 * so the shell and the command palette can ask for it without carrying the
 * sheet's code in the boot bundle (GRE-8208).
 */
export const OPEN_SHORTCUTS_EVENT = "gsam:open-shortcuts";

export function openShortcutsSheet() {
  window.dispatchEvent(new CustomEvent(OPEN_SHORTCUTS_EVENT));
}

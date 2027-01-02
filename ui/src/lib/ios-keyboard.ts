/**
 * iOS pans the page, not the layout, when the keyboard opens: sticky and
 * fixed bars stay where the full-height page put them. Two consequences on a
 * phone: the sticky header (and its Dynamic Island padding) slides off the top
 * while typing, and after the keyboard closes iOS can leave the page panned,
 * so the tab bar and composer sit mid-screen until the next scroll.
 *
 * This keeps `--vv-offset-top` in step with the visible area so the header can
 * follow it, and `--vv-bottom-inset` with how much of the page's bottom edge
 * the keyboard hides (iOS often stops panning short of it), so the composer
 * can rise above the keyboard. It also nudges the page by a pixel once the
 * keyboard has gone if iOS left it panned, which makes it lay the page out
 * again.
 *
 * While the keyboard is open it also marks the root `data-keyboard-open` and
 * publishes `--vv-height`, so a tall questionnaire in the composer dock can
 * scroll inside the visible area, and brings the focused answer into view when
 * the visible height changes or focus moves. Scrolling by hand never does.
 */
const SETTLE_DELAY_MS = 300;
/** Smaller height changes are browser bars, not a keyboard. */
const KEYBOARD_MIN_HEIGHT_PX = 120;

function isEditable(element: Element | null): boolean {
  if (!element) return false;
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) return true;
  return element instanceof HTMLElement && element.isContentEditable;
}

export function startVisualViewportSync(win: Window = window): () => void {
  const viewport = win.visualViewport;
  if (!viewport) return () => {};
  const root = win.document.documentElement;
  let frame = 0;
  let settleTimer: ReturnType<typeof setTimeout> | undefined;
  let previousHeight: number | undefined;

  const revealQuestionField = () => {
    if (root.dataset.keyboardOpen !== "true") return;
    const field = win.document.activeElement;
    if (!isEditable(field) || !field?.closest(".tc-question-page")) return;
    field.scrollIntoView({ block: "nearest", inline: "nearest" });
  };

  const publishKeyboard = () => {
    const { height, scale } = viewport;
    // Pinch zoom also shrinks the visible height, so it is not a keyboard.
    if (scale === 1 && height > 0 && root.clientHeight - height > KEYBOARD_MIN_HEIGHT_PX) {
      root.dataset.keyboardOpen = "true";
      root.style.setProperty("--vv-height", `${height}px`);
    } else {
      delete root.dataset.keyboardOpen;
      root.style.removeProperty("--vv-height");
    }
    if (height !== previousHeight) revealQuestionField();
    previousHeight = height;
  };

  const publishOffset = () => {
    win.cancelAnimationFrame(frame);
    frame = win.requestAnimationFrame(() => {
      const offset = Number.isFinite(viewport.offsetTop) ? Math.max(0, viewport.offsetTop) : 0;
      const hidden = win.innerHeight - viewport.height - offset;
      root.style.setProperty("--vv-offset-top", `${offset}px`);
      root.style.setProperty("--vv-bottom-inset", `${Number.isFinite(hidden) ? Math.max(0, hidden) : 0}px`);
      publishKeyboard();
    });
  };

  const settleAfterKeyboard = () => {
    clearTimeout(settleTimer);
    settleTimer = setTimeout(() => {
      if (isEditable(win.document.activeElement)) return; // still typing
      if (viewport.offsetTop < 1) return; // iOS put the page back itself
      win.scrollTo(win.scrollX, win.scrollY + 1);
      win.scrollTo(win.scrollX, win.scrollY - 1);
      publishOffset();
    }, SETTLE_DELAY_MS);
  };

  viewport.addEventListener("resize", publishOffset);
  viewport.addEventListener("scroll", publishOffset);
  viewport.addEventListener("resize", settleAfterKeyboard);
  win.document.addEventListener("focusout", settleAfterKeyboard);
  win.document.addEventListener("focusin", revealQuestionField);
  publishOffset();

  return () => {
    viewport.removeEventListener("resize", publishOffset);
    viewport.removeEventListener("scroll", publishOffset);
    viewport.removeEventListener("resize", settleAfterKeyboard);
    win.document.removeEventListener("focusout", settleAfterKeyboard);
    win.document.removeEventListener("focusin", revealQuestionField);
    win.cancelAnimationFrame(frame);
    clearTimeout(settleTimer);
    root.style.removeProperty("--vv-offset-top");
    root.style.removeProperty("--vv-bottom-inset");
    root.style.removeProperty("--vv-height");
    delete root.dataset.keyboardOpen;
  };
}

/**
 * Gem avatars look towards the pointer. One shared listener serves every
 * avatar on the page: on each animation frame it reads all their positions,
 * then writes `--gem-gx`, `--gem-gy` (face offset, SVG units) and
 * `--gem-tilt` (body tilt) on each. Off for reduced motion and for touch-only
 * devices, where there is no pointer to follow.
 */
const followers = new Set<HTMLElement>();
let pointer: { x: number; y: number } | null = null;
let frame = 0;
let listening = false;

const REACH = 180; // px from the avatar's centre at which it looks fully across.
const FACE_X = 4, FACE_Y = 3.5, TILT = 5;

export function pointerFollowEnabled() {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(hover: hover) and (pointer: fine)").matches && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Where an avatar centred at (cx, cy) should look for a pointer at (px, py): each axis in -1..1. */
export function gazeTowards(cx: number, cy: number, px: number, py: number) {
  const dx = px - cx, dy = py - cy, distance = Math.hypot(dx, dy);
  if (distance < 1) return { x: 0, y: 0 };
  const reach = Math.min(1, distance / REACH);
  return { x: (dx / distance) * reach, y: (dy / distance) * reach };
}

function write(element: HTMLElement, x: number, y: number) {
  element.style.setProperty("--gem-gx", `${(x * FACE_X).toFixed(2)}px`);
  element.style.setProperty("--gem-gy", `${(y * FACE_Y).toFixed(2)}px`);
  element.style.setProperty("--gem-tilt", `${(x * TILT).toFixed(2)}deg`);
}

function update() {
  frame = 0;
  if (!pointer) return;
  const height = window.innerHeight;
  // Read every position first, then write, so the browser lays out once.
  const reads: Array<[HTMLElement, number, number]> = [];
  for (const element of followers) {
    const rect = element.getBoundingClientRect();
    if (rect.width === 0 || rect.bottom < 0 || rect.top > height) continue;
    reads.push([element, rect.left + rect.width / 2, rect.top + rect.height / 2]);
  }
  for (const [element, cx, cy] of reads) {
    const gaze = gazeTowards(cx, cy, pointer.x, pointer.y);
    write(element, gaze.x, gaze.y);
  }
}

function onMove(event: PointerEvent) {
  if (event.pointerType && event.pointerType !== "mouse" && event.pointerType !== "pen") return;
  pointer = { x: event.clientX, y: event.clientY };
  if (!frame) frame = window.requestAnimationFrame(update);
}

function onLeave() {
  pointer = null;
  for (const element of followers) write(element, 0, 0);
}

/** Start following the pointer with this element. Returns the function that stops it. */
export function followPointer(element: HTMLElement): () => void {
  if (!pointerFollowEnabled()) return () => {};
  followers.add(element);
  if (!listening) {
    window.addEventListener("pointermove", onMove, { passive: true });
    document.documentElement.addEventListener("pointerleave", onLeave);
    listening = true;
  }
  if (pointer && !frame) frame = window.requestAnimationFrame(update);
  return () => {
    followers.delete(element);
    if (followers.size || !listening) return;
    window.removeEventListener("pointermove", onMove);
    document.documentElement.removeEventListener("pointerleave", onLeave);
    if (frame) window.cancelAnimationFrame(frame);
    frame = 0;
    listening = false;
  };
}

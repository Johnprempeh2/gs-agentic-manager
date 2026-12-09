// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APP_UPDATE_READY_EVENT } from "@/lib/service-worker-updates";
import { AppUpdateNotice } from "./AppUpdateNotice";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("AppUpdateNotice", () => {
  let container: HTMLDivElement;
  let root: Root;
  const reload = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    reload.mockReset();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root.render(<AppUpdateNotice reload={reload} />));
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
  });

  const notice = () => container.querySelector('[data-testid="app-update-notice"]');
  const reloadButton = () => container.querySelector<HTMLButtonElement>("button:not([aria-label])");
  const dismissButton = () => container.querySelector<HTMLButtonElement>('button[aria-label="Dismiss update notice"]');
  const fireUpdateReady = () => act(() => window.dispatchEvent(new Event(APP_UPDATE_READY_EVENT)));
  const setVisibility = (state: DocumentVisibilityState) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
    act(() => document.dispatchEvent(new Event("visibilitychange")));
  };

  it("renders nothing until a new version is ready", () => {
    expect(notice()).toBeNull();
  });

  it("keeps offering Reload after 15 s and after the tab is hidden and shown again", () => {
    fireUpdateReady();
    expect(notice()?.textContent).toContain("A new version of GSAM is ready");
    expect(reloadButton()?.textContent).toBe("Reload");

    act(() => vi.advanceTimersByTime(16_000));
    expect(reloadButton()?.textContent).toBe("Reload");

    setVisibility("hidden");
    setVisibility("visible");
    expect(reloadButton()?.textContent).toBe("Reload");

    act(() => reloadButton()?.click());
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("dismiss hides the offer for this version only; a newer version offers again", () => {
    fireUpdateReady();
    act(() => dismissButton()?.click());
    expect(notice()).toBeNull();

    act(() => vi.advanceTimersByTime(60_000));
    expect(notice()).toBeNull();

    fireUpdateReady();
    expect(notice()).not.toBeNull();
    expect(reloadButton()?.textContent).toBe("Reload");
  });
});

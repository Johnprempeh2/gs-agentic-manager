// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startVisualViewportSync } from "./ios-keyboard";

class FakeViewport extends EventTarget {
  offsetTop = 0;
  height = 800;
  scale = 1;
}

describe("startVisualViewportSync", () => {
  let viewport: FakeViewport;
  let stop: () => void;
  const scrollTo = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    viewport = new FakeViewport();
    Object.defineProperty(window, "visualViewport", { value: viewport, configurable: true });
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => { cb(0); return 1; });
    window.scrollTo = scrollTo as unknown as typeof window.scrollTo;
    scrollTo.mockClear();
    stop = startVisualViewportSync(window);
  });

  afterEach(() => {
    stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("keeps --vv-offset-top in step with how far iOS panned the page", () => {
    viewport.offsetTop = 240;
    viewport.dispatchEvent(new Event("scroll"));
    expect(document.documentElement.style.getPropertyValue("--vv-offset-top")).toBe("240px");
  });

  it("publishes how much of the page's bottom edge the keyboard hides", () => {
    Object.defineProperty(window, "innerHeight", { value: 714, configurable: true });
    viewport.height = 384;
    viewport.offsetTop = 319; // iOS stopped 11 px short of the bottom
    viewport.dispatchEvent(new Event("resize"));
    expect(document.documentElement.style.getPropertyValue("--vv-bottom-inset")).toBe("11px");

    viewport.offsetTop = 330; // panned all the way: nothing hidden
    viewport.dispatchEvent(new Event("scroll"));
    expect(document.documentElement.style.getPropertyValue("--vv-bottom-inset")).toBe("0px");
  });

  it("nudges the page once the keyboard has closed but iOS left it panned", () => {
    viewport.offsetTop = 180;
    document.dispatchEvent(new FocusEvent("focusout"));
    vi.advanceTimersByTime(300);
    expect(scrollTo).toHaveBeenCalledTimes(2);
  });

  it("leaves the page alone while typing or once iOS has settled it", () => {
    const input = document.createElement("textarea");
    document.body.appendChild(input);
    input.focus();
    viewport.offsetTop = 180;
    document.dispatchEvent(new FocusEvent("focusout"));
    vi.advanceTimersByTime(300);
    expect(scrollTo).not.toHaveBeenCalled();

    input.blur();
    input.remove();
    viewport.offsetTop = 0;
    viewport.dispatchEvent(new Event("resize"));
    vi.advanceTimersByTime(300);
    expect(scrollTo).not.toHaveBeenCalled();
  });

  describe("question answers", () => {
    let page: HTMLElement;
    let field: HTMLTextAreaElement;
    const root = document.documentElement;

    const resizeTo = (height: number) => {
      viewport.height = height;
      viewport.dispatchEvent(new Event("resize"));
    };

    beforeEach(() => {
      Object.defineProperty(root, "clientHeight", { value: 800, configurable: true });
      page = document.createElement("div");
      page.className = "tc-question-page";
      field = document.createElement("textarea");
      field.scrollIntoView = vi.fn();
      page.append(field);
      document.body.append(page);
    });

    afterEach(() => {
      page.remove();
      Reflect.deleteProperty(root, "clientHeight");
    });

    it("reveals the field when the keyboard opens, then lets the reader scroll", () => {
      field.focus();
      expect(field.scrollIntoView).not.toHaveBeenCalled();
      resizeTo(420);
      expect(root.dataset.keyboardOpen).toBe("true");
      expect(root.style.getPropertyValue("--vv-height")).toBe("420px");
      expect(field.scrollIntoView).toHaveBeenCalledTimes(1);
      expect(field.scrollIntoView).toHaveBeenCalledWith({ block: "nearest", inline: "nearest" });

      page.dispatchEvent(new Event("scroll"));
      viewport.dispatchEvent(new Event("scroll"));
      expect(field.scrollIntoView).toHaveBeenCalledTimes(1);

      field.blur();
      field.focus();
      expect(field.scrollIntoView).toHaveBeenCalledTimes(2);

      resizeTo(800);
      expect(root.dataset.keyboardOpen).toBeUndefined();
      expect(root.style.getPropertyValue("--vv-height")).toBe("");
      expect(field.scrollIntoView).toHaveBeenCalledTimes(2);
    });

    it("ignores other fields, browser bars, pinch zoom, and a stopped sync", () => {
      page.className = "";
      field.focus();
      resizeTo(420);
      expect(field.scrollIntoView).not.toHaveBeenCalled();

      page.className = "tc-question-page";
      resizeTo(720);
      expect(root.dataset.keyboardOpen).toBeUndefined();
      viewport.scale = 2;
      resizeTo(400);
      expect(root.dataset.keyboardOpen).toBeUndefined();

      viewport.scale = 1;
      resizeTo(420);
      expect(field.scrollIntoView).toHaveBeenCalledTimes(1);
      stop();
      expect(root.dataset.keyboardOpen).toBeUndefined();
      resizeTo(380);
      expect(field.scrollIntoView).toHaveBeenCalledTimes(1);
    });
  });
});

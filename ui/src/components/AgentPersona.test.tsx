// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appearanceForPalette, gemLook } from "@greatstone/shared";
import { AgentAvatar } from "./AgentAvatar";
import { AgentCharacter } from "./AgentCharacter";
import { useAgentAppearanceDraft } from "../hooks/useAgentAppearanceDraft";

const renderer = vi.hoisted(() => ({ destroy: vi.fn(), setDefinition: vi.fn(), setAnimation: vi.fn() }));
const createCharacter = vi.hoisted(() => vi.fn(() => renderer));
vi.mock("@greatstone/shared/cliplab/runtime", () => ({ createCharacter }));
vi.mock("@greatstone/shared/cliplab/definition", () => ({ characterDefinition: vi.fn(value => value), animationId: vi.fn(value => value) }));
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let host: HTMLDivElement;
let observers: Array<(entries: any[]) => void>;
let reduced = false;
const appearance = appearanceForPalette("bubblegum-sky");
beforeEach(() => {
  vi.clearAllMocks(); observers = []; reduced = false;
  sessionStorage.clear();
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: (entries: any[]) => void) { observers.push(callback); }
    observe() {} disconnect() {}
  });
  vi.stubGlobal("matchMedia", () => ({ matches: reduced, addEventListener() {}, removeEventListener() {} }));
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
async function show() { await act(async () => { for (const observer of observers) observer([{ isIntersecting: true }]); }); }
describe("agent persona presentation", () => {
  it("draws 500 gems without a live renderer: one shared picture, and SVG ids of their own", async () => {
    await act(async () => root.render(<>{Array.from({ length: 500 }, (_, i) => <AgentAvatar key={i} appearance={i % 2 ? appearance : gemLook("gs-tide", "flat", "heart")} size={24} />)}</>));
    expect(host.querySelectorAll('[data-slot="agent-avatar"] svg')).toHaveLength(500);
    expect(host.querySelector("canvas")).toBeNull();
    const pictures = Array.from(host.querySelectorAll("img"), (image) => image.src);
    expect(pictures).toHaveLength(250);
    expect(new Set(pictures).size).toBe(1);
    expect(createCharacter).not.toHaveBeenCalled();
    const ids = Array.from(host.querySelectorAll("svg [id]"), (node) => node.id);
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
    expect(host.querySelector('[data-slot="agent-avatar"]')?.className).toContain("size-6");
  });
  it("shows a saved character as a gem in the same colour and names it for screen readers", async () => {
    await act(async () => root.render(<AgentAvatar appearance={appearance} name="Chief of Staff" size={48} label="Chief of Staff" />));
    const avatar = host.querySelector('[data-slot="agent-avatar"]')!;
    expect(avatar.getAttribute("data-gem-style")).toBe("refined");
    expect(avatar.getAttribute("role")).toBe("img");
    expect(avatar.getAttribute("aria-label")).toBe("Chief of Staff");
    expect(avatar.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  });
  it("draws the hero character as a gem without starting the old live engine", async () => {
    await act(async () => root.render(<><AgentCharacter appearance={appearance} /><AgentCharacter appearance={appearance} /></>));
    await show();
    expect(createCharacter).not.toHaveBeenCalled();
    expect(host.querySelector("canvas")).toBeNull();
    expect(host.querySelectorAll('[data-slot="agent-avatar"] svg')).toHaveLength(2);
  });
  it("leaves gems still for reduced motion", async () => {
    reduced = true;
    const listen = vi.spyOn(window, "addEventListener");
    await act(async () => root.render(<AgentCharacter appearance={appearance} />));
    expect(listen.mock.calls.some(([type]) => type === "pointermove")).toBe(false);
  });
  it("selects the correct saved draft when the company changes without remounting", async () => {
    let draft!: ReturnType<typeof useAgentAppearanceDraft>;
    function Draft({ company }: { company: string }) { draft = useAgentAppearanceDraft(`${company}:new-agent`); return null; }
    sessionStorage.setItem("paperclip.agent-appearance.two:new-agent", JSON.stringify(appearance));
    await act(async () => root.render(<Draft company="one" />));
    const first = draft.appearance;
    await act(async () => root.render(<Draft company="two" />));
    expect(draft.appearance).toEqual(appearance);
    await act(async () => root.render(<Draft company="one" />));
    expect(draft.appearance).toEqual(first);
  });
  it("retains the draft assignment across remounts and clears it only after creation", async () => {
    let draft!: ReturnType<typeof useAgentAppearanceDraft>;
    function Draft() { draft = useAgentAppearanceDraft("company:new-agent"); return null; }
    await act(async () => root.render(<Draft />));
    const first = draft.appearance;
    await act(async () => root.render(null));
    await act(async () => root.render(<Draft />));
    expect(draft.appearance).toEqual(first);
    expect(JSON.parse(sessionStorage.getItem("paperclip.agent-appearance.company:new-agent")!)).toEqual(first);
    draft.clear();
    expect(sessionStorage.getItem("paperclip.agent-appearance.company:new-agent")).toBeNull();
  });
});

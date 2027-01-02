// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AGENT_GEM_CUTS, AGENT_GEM_MARKS, AGENT_GEM_SHAPES, AGENT_GEM_STYLES, AGENT_GEM_WEAR, AGENT_PALETTE_IDS, GREATSTONE_AGENT_PALETTE_IDS, appearanceForPalette, gemAppearance, gemLook, withAgentPhoto } from "@greatstone/shared";
import { AgentAppearanceEditor } from "./AgentAppearanceEditor";
import { AgentAppearancePicker } from "./AgentAppearancePicker";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const agent = { id: "agent-1", name: "Everest", status: "idle", appearance: appearanceForPalette("violet-ember") };
let root: Root;
let host: HTMLDivElement;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
    new Response(JSON.stringify({ ...agent, ...JSON.parse(String(init?.body ?? "{}")) }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

function radio(label: string) {
  const input = document.body.querySelector<HTMLInputElement>(`input[type="radio"][aria-label="${label}"]`);
  if (!input) throw new Error(`No palette option labelled ${label}`);
  return input;
}
function button(name: string) {
  const match = [...document.body.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === name || b.getAttribute("aria-label") === name);
  if (!match) throw new Error(`No button ${name}`);
  return match;
}

describe("AgentAppearanceEditor", () => {
  it("PATCHes the agent with the chosen palette as its appearance", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const invalidate = vi.spyOn(client, "invalidateQueries");
    await act(async () => root.render(
      <QueryClientProvider client={client}><AgentAppearanceEditor agent={agent} companyId="company-1" /></QueryClientProvider>,
    ));

    await act(async () => button("Change Everest's look").click());
    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain("Agent look");
    expect(radio("Violet ember").checked).toBe(true);
    expect(document.activeElement).toBe(radio("Violet ember"));
    expect(button("Save look").disabled).toBe(true);

    await act(async () => radio("Lime").click());
    expect(radio("Lime").checked).toBe(true);
    expect(document.body.textContent).toContain("Refined emerald gem, Lime, Greatstone");
    expect(button("Save look").disabled).toBe(false);

    await act(async () => button("Save look").click());

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/agents/agent-1?companyId=company-1");
    expect(init?.method).toBe("PATCH");
    expect(JSON.parse(String(init?.body))).toEqual({
      appearance: gemAppearance("gs-lime", "refined", "emerald"),
    });
    // Every avatar of this agent reads its palette from these queries.
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["agents", "detail"] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["agents", "company-1"], exact: true });
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  });

  it("keeps the picker open with the message when saving fails, and Cancel discards the draft", async () => {
    fetchMock.mockImplementationOnce(async () => new Response(JSON.stringify({ error: "Agent not found" }), {
      status: 404, headers: { "Content-Type": "application/json" },
    }));
    const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    await act(async () => root.render(
      <QueryClientProvider client={client}><AgentAppearanceEditor agent={agent} companyId="company-1" /></QueryClientProvider>,
    ));
    await act(async () => button("Change Everest's look").click());
    await act(async () => radio("Tide").click());
    await act(async () => button("Save look").click());
    expect(document.body.querySelector('[role="alert"]')?.textContent).toBeTruthy();
    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();

    await act(async () => button("Cancel").click());
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    await act(async () => button("Change Everest's look").click());
    expect(radio("Violet ember").checked).toBe(true);
  });
});

describe("AgentAppearancePicker", () => {
  it("offers every palette as one labelled radio group, Greatstone first", async () => {
    await act(async () => root.render(
      <AgentAppearancePicker value={gemAppearance("deep-tide")} agentName="Atlas" onSave={() => undefined}>
        <button type="button">Open</button>
      </AgentAppearancePicker>,
    ));
    await act(async () => button("Open").click());
    const legends = [...document.body.querySelectorAll("fieldset > legend")].map((legend) => legend.textContent);
    expect(legends).toEqual(["Style", "Shape", "Face", "Wearing", "Greatstone", "Classic", "A symbol instead of a face"]);
    expect(document.body.querySelector('input[aria-label="Character"]')).toBeNull();
    const radios = [...document.body.querySelectorAll<HTMLInputElement>('[data-palette-id] input[type="radio"]')];
    expect(radios).toHaveLength(AGENT_PALETTE_IDS.length);
    expect(new Set(radios.map((input) => input.name)).size).toBe(1);
    expect(radios.slice(0, GREATSTONE_AGENT_PALETTE_IDS.length).map((input) => input.value)).toEqual([...GREATSTONE_AGENT_PALETTE_IDS]);
    expect(radios.every((input) => input.getAttribute("aria-label"))).toBe(true);
    const preview = document.body.querySelector('[role="img"]');
    expect(preview?.getAttribute("aria-label")).toBe("Atlas: Refined brilliant gem, Deep tide, Classic");
    await act(async () => radio("Orchid").click());
    expect(document.body.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe("Atlas: Refined brilliant gem, Orchid, Greatstone");
  });

  it("shows an old character as a gem, offers styles and cuts, and saves the whole look", async () => {
    const onSave = vi.fn();
    await act(async () => root.render(
      <AgentAppearancePicker value={appearanceForPalette("gs-orchid")} agentName="Keystone" onSave={onSave}>
        <button type="button">Open</button>
      </AgentAppearancePicker>,
    ));
    await act(async () => button("Open").click());
    expect(document.body.querySelectorAll('[data-option] input[type="radio"]')).toHaveLength(AGENT_GEM_STYLES.length + AGENT_GEM_SHAPES.length + AGENT_GEM_MARKS.length + AGENT_GEM_WEAR.length + 1);
    expect(radio("Refined").checked).toBe(true);
    // Opening on a converted look is not a change.
    expect(button("Save look").disabled).toBe(true);

    await act(async () => radio("Obsidian").click());
    await act(async () => radio("Heart").click());
    await act(async () => radio("Tide").click());
    expect(document.body.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe("Keystone: Obsidian heart gem, Tide, Greatstone");
    // Colour previews follow the chosen look.
    expect(document.body.querySelector('[data-palette-id="gs-lime"] [data-slot="agent-avatar"]')?.getAttribute("data-gem-style")).toBe("obsidian");
    expect(document.body.querySelector('[data-palette-id="gs-lime"] [data-slot="agent-avatar"]')?.getAttribute("data-gem-cut")).toBe("heart");

    await act(async () => button("Save look").click());
    expect(onSave).toHaveBeenCalledWith(gemAppearance("gs-tide", "obsidian", "heart"));
  });

  it("offers newer shapes, faces, symbols and things to wear, except in the flat style", async () => {
    const onSave = vi.fn();
    await act(async () => root.render(
      <AgentAppearancePicker value={gemAppearance("gs-lime")} agentName="Keystone" onSave={onSave}>
        <button type="button">Open</button>
      </AgentAppearancePicker>,
    ));
    await act(async () => button("Open").click());
    await act(async () => radio("Star").click());
    await act(async () => radio("Sunglasses").click());
    expect(document.body.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe("Keystone: Refined star gem, sunglasses, Lime, Greatstone");
    await act(async () => radio("Flat cut").click());
    expect(document.body.querySelectorAll('[data-option] input[type="radio"]')).toHaveLength(AGENT_GEM_STYLES.length + AGENT_GEM_CUTS.length);
    expect(radio("Brilliant").checked).toBe(true);
    await act(async () => radio("Glass").click());
    await act(async () => radio("Stacked stones").click());
    await act(async () => radio("Rocket").click());
    await act(async () => radio("Top hat").click());
    expect(document.body.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe("Keystone: Glass stacked stones gem, rocket, top hat, Lime, Greatstone");
    // A symbol takes the face's place.
    expect(radio("Smile").checked).toBe(false);
    await act(async () => button("Save look").click());
    expect(onSave).toHaveBeenCalledWith(gemLook("gs-lime", "glass", "stack", "rocket", "tophat"));
  });

  it("takes the person's own picture, says what is wrong with a bad one, and goes back to the gem", async () => {
    const photo = "0b0e4a52-3c1c-4f0e-9d5f-6a3f1f2c7b11", value = gemLook("gs-lime", "glass", "star", "wink");
    const onSave = vi.fn(), onUpload = vi.fn().mockRejectedValueOnce(new Error("The browser cannot open this file as a picture.")).mockResolvedValue(photo);
    await act(async () => root.render(
      <AgentAppearancePicker value={value} agentName="Keystone" onSave={onSave} onUpload={onUpload}>
        <button type="button">Open</button>
      </AgentAppearancePicker>,
    ));
    await act(async () => button("Open").click());
    const choose = async () => {
      const input = document.body.querySelector<HTMLInputElement>('input[type="file"]')!;
      Object.defineProperty(input, "files", { configurable: true, value: [new File(["x"], "me.heic")] });
      await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    };
    await choose();
    expect(document.body.querySelector('[role="alert"]')?.textContent).toContain("cannot open this file");
    expect(button("Save look").disabled).toBe(true);
    await choose();
    expect(document.body.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe("Keystone: Your own picture");
    // The choices keep showing gems.
    expect(document.body.querySelectorAll("[data-photo]")).toHaveLength(1);
    await act(async () => button("Use the gem").click());
    expect(button("Save look").disabled).toBe(true);
    await choose();
    await act(async () => button("Save look").click());
    expect(onSave).toHaveBeenCalledWith(withAgentPhoto(value, photo));
  });
});

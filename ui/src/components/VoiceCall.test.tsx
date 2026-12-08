// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VoiceCallBar, VoiceCallHeaderButton } from "./VoiceCallBar";
import { VoiceCallSettingsSection, parseVocabulary } from "./VoiceCallSettingsSection";

const mockVoiceCallsApi = vi.hoisted(() => ({ status: vi.fn(), start: vi.fn(), end: vi.fn(), turn: vi.fn() }));
const mockAccessApi = vi.hoisted(() => ({ getCurrentBoardAccess: vi.fn() }));
vi.mock("@/api/voiceCalls", () => ({ voiceCallsApi: mockVoiceCallsApi }));
vi.mock("@/api/access", () => ({ accessApi: mockAccessApi }));
vi.mock("@/context/CompanyContext", () => ({ useOptionalCompany: () => ({ selectedCompanyId: "c1" }) }));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

async function flush() {
  for (let i = 0; i < 10; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}

describe("voice calls UI", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    mockAccessApi.getCurrentBoardAccess.mockResolvedValue({ isInstanceAdmin: true });
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.clearAllMocks();
  });

  const render = async (node: React.ReactNode) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => root.render(<QueryClientProvider client={client}>{node}</QueryClientProvider>));
    await flush();
  };

  it("hides the Call button when voice calls are not available", async () => {
    mockVoiceCallsApi.status.mockResolvedValue({ enabled: false, detail: "The voice service is not running", speech: "local", model: "haiku", maxMinutes: 30 });
    await render(<VoiceCallHeaderButton companyId="c1" agent={{ id: "a1", name: "Everest" }} isMobile={false} />);
    await vi.waitFor(() => expect(mockVoiceCallsApi.status).toHaveBeenCalled());
    await flush();
    expect(container.querySelector("[data-testid=voice-call-header-start]")).toBeNull();
  });

  it("on a phone, puts Call in the header and keeps the bar out of the thread until a call starts", async () => {
    mockVoiceCallsApi.status.mockResolvedValue({ enabled: true, detail: null, speech: "local", model: "haiku", maxMinutes: 30 });
    await render(
      <>
        <VoiceCallHeaderButton companyId="c1" agent={{ id: "phone-a1", name: "Everest" }} isMobile />
        <VoiceCallBar companyId="c1" agent={{ id: "phone-a1", name: "Everest" }} isMobile />
      </>,
    );
    await vi.waitFor(() => expect(container.querySelector("[data-testid=voice-call-header-start]")?.getAttribute("aria-label")).toBe("Call Everest"));
    expect(container.querySelector("[data-testid=voice-call-bar]")).toBeNull();
    expect(container.querySelector("[data-testid=voice-call-start]")).toBeNull();
  });

  it("on a phone, a tap in the header drives the same call as the bar and explains a missing microphone", async () => {
    mockVoiceCallsApi.status.mockResolvedValue({ enabled: true, detail: null, speech: "local", model: "haiku", maxMinutes: 30 });
    const mediaDevices = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
    Object.defineProperty(navigator, "mediaDevices", { value: undefined, configurable: true });
    try {
      await render(
        <>
          <VoiceCallHeaderButton companyId="c1" agent={{ id: "phone-a2", name: "Everest" }} isMobile />
          <VoiceCallBar companyId="c1" agent={{ id: "phone-a2", name: "Everest" }} isMobile />
        </>,
      );
      await vi.waitFor(() => expect(container.querySelector("[data-testid=voice-call-header-start]")).not.toBeNull());
      await act(async () => (container.querySelector("[data-testid=voice-call-header-start]") as HTMLButtonElement).click());
      await flush();
      expect(container.querySelector("[data-testid=voice-call-bar]")?.textContent).toContain("cannot use the microphone");
      expect(container.querySelector("[data-testid=voice-call-bar]")?.className).toContain("gs-under-page-bar");
      expect(mockVoiceCallsApi.start).not.toHaveBeenCalled();
    } finally {
      if (mediaDevices) Object.defineProperty(navigator, "mediaDevices", mediaDevices);
      else delete (navigator as { mediaDevices?: unknown }).mediaDevices;
    }
  });

  it("on an iPhone, switches to a call audio session so silent mode does not mute the agent", async () => {
    mockVoiceCallsApi.status.mockResolvedValue({ enabled: true, detail: null, speech: "local", model: "haiku", maxMinutes: 30 });
    const types: string[] = [];
    const audioSession = { set type(value: string) { types.push(value); }, get type() { return types.at(-1) ?? "auto"; } };
    const refused = Object.assign(new Error("denied"), { name: "NotAllowedError" });
    class FakeAudioContext { state = "running"; resume() { return Promise.resolve(); } close() { return Promise.resolve(); } }
    const saved = {
      mediaDevices: Object.getOwnPropertyDescriptor(navigator, "mediaDevices"),
      audioContext: (window as { AudioContext?: unknown }).AudioContext,
    };
    Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia: vi.fn().mockRejectedValue(refused) }, configurable: true });
    Object.defineProperty(navigator, "audioSession", { value: audioSession, configurable: true });
    (window as { AudioContext?: unknown }).AudioContext = FakeAudioContext;
    try {
      await render(<VoiceCallHeaderButton companyId="c1" agent={{ id: "phone-a3", name: "Mikey" }} isMobile />);
      await vi.waitFor(() => expect(container.querySelector("[data-testid=voice-call-header-start]")).not.toBeNull());
      await act(async () => (container.querySelector("[data-testid=voice-call-header-start]") as HTMLButtonElement).click());
      await flush();
      // Set before the call's audio starts, and handed back when it ends.
      expect(types).toEqual(["play-and-record", "auto"]);
    } finally {
      if (saved.mediaDevices) Object.defineProperty(navigator, "mediaDevices", saved.mediaDevices);
      else delete (navigator as { mediaDevices?: unknown }).mediaDevices;
      delete (navigator as { audioSession?: unknown }).audioSession;
      (window as { AudioContext?: unknown }).AudioContext = saved.audioContext;
    }
  });

  it("on desktop, offers a labelled Call button in the header and no bar until a call starts", async () => {
    mockVoiceCallsApi.status.mockResolvedValue({ enabled: true, detail: null, speech: "local", model: "haiku", maxMinutes: 30 });
    await render(
      <>
        <VoiceCallHeaderButton companyId="c1" agent={{ id: "desk-a1", name: "Everest" }} isMobile={false} />
        <VoiceCallBar companyId="c1" agent={{ id: "desk-a1", name: "Everest" }} />
      </>,
    );
    await vi.waitFor(() => expect(container.querySelector("[data-testid=voice-call-header-start]")?.textContent).toContain("Call"));
    expect(container.querySelector("[data-testid=voice-call-header-start]")?.getAttribute("aria-label")).toBe("Call Everest");
    expect(container.querySelector("[data-testid=voice-call-bar]")).toBeNull();
    expect(container.querySelector("[data-testid=voice-call-live]")).toBeNull();
  });

  it("shows why calls are unavailable in Settings and saves a speech choice", async () => {
    mockVoiceCallsApi.status.mockResolvedValue({ enabled: false, detail: "The voice service is not running", speech: "local", model: "haiku", maxMinutes: 30 });
    const onChange = vi.fn();
    await render(<VoiceCallSettingsSection settings={undefined} disabled={false} onChange={onChange} />);
    await vi.waitFor(() => expect(container.querySelector("[data-testid=voice-call-settings-status]")?.textContent).toContain("The voice service is not running"));
    const hosted = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Hosted speech"));
    await act(async () => hosted!.click());
    expect(onChange).toHaveBeenCalledWith({ speech: "openai", voice: undefined });
    const deeper = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Deeper answers"));
    await act(async () => deeper!.click());
    expect(onChange).toHaveBeenLastCalledWith({ brainModel: "sonnet" });
  });

  it("lists words learned on calls and forgets one", async () => {
    mockVoiceCallsApi.status.mockResolvedValue({ enabled: true, detail: null, speech: "local", model: "haiku", maxMinutes: 30 });
    const onChange = vi.fn();
    const settings = { corrections: [{ heard: "strata freak", meant: "Strata Freight" }, { heard: "doggone", meant: "Dagon" }] };
    await render(<VoiceCallSettingsSection settings={settings} disabled={false} onChange={onChange} />);
    await vi.waitFor(() => expect(container.querySelector("[data-testid=voice-call-corrections]")?.textContent).toContain("Strata Freight"));
    const forget = container.querySelector("button[aria-label='Forget doggone']") as HTMLButtonElement;
    await act(async () => forget.click());
    expect(onChange).toHaveBeenLastCalledWith({ corrections: [{ heard: "strata freak", meant: "Strata Freight" }] });
  });

  it("lets an admin switch off the follow-up after a call", async () => {
    mockVoiceCallsApi.status.mockResolvedValue({ enabled: true, detail: null, speech: "local", model: "haiku", maxMinutes: 30 });
    const onChange = vi.fn();
    await render(<VoiceCallSettingsSection settings={undefined} disabled={false} onChange={onChange} />);
    await vi.waitFor(() => expect(container.querySelector("[aria-label='After the call']")).not.toBeNull());
    const off = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Just save the transcript"));
    await act(async () => off!.click());
    expect(onChange).toHaveBeenLastCalledWith({ followUp: false });
  });

  it("reads the word list one per line or comma, without repeats", () => {
    expect(parseVocabulary("Strata Freight\n dagon, Dagon ,\n\nGRE")).toEqual(["Strata Freight", "dagon", "GRE"]);
  });

  it("is only for instance admins", async () => {
    mockAccessApi.getCurrentBoardAccess.mockResolvedValue({ isInstanceAdmin: false });
    mockVoiceCallsApi.status.mockResolvedValue({ enabled: true, detail: null, speech: "local", model: "haiku", maxMinutes: 30 });
    await render(<VoiceCallSettingsSection settings={undefined} disabled={false} onChange={vi.fn()} />);
    await vi.waitFor(() => expect(mockAccessApi.getCurrentBoardAccess).toHaveBeenCalled());
    expect(container.querySelector("[data-testid=voice-call-settings-section]")).toBeNull();
  });
});

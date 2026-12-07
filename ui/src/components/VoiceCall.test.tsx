// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VoiceCallBar } from "./VoiceCallBar";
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
    await render(<VoiceCallBar companyId="c1" agent={{ id: "a1", name: "Everest" }} />);
    await vi.waitFor(() => expect(mockVoiceCallsApi.status).toHaveBeenCalled());
    expect(container.querySelector("[data-testid=voice-call-start]")).toBeNull();
  });

  it("offers a call with the agent when available", async () => {
    mockVoiceCallsApi.status.mockResolvedValue({ enabled: true, detail: null, speech: "local", model: "haiku", maxMinutes: 30 });
    await render(<VoiceCallBar companyId="c1" agent={{ id: "a1", name: "Everest" }} />);
    await vi.waitFor(() => expect(container.querySelector("[data-testid=voice-call-start]")?.textContent).toContain("Call Everest"));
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

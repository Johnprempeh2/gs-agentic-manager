// @vitest-environment jsdom

import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { queryKeys } from "@/lib/queryKeys";
import { formatDateTime } from "@/lib/utils";
import { InstanceGeneralSettings } from "./InstanceGeneralSettings";

const mockAuthApi = vi.hoisted(() => ({ signOut: vi.fn() }));
const mockHealthApi = vi.hoisted(() => ({ get: vi.fn() }));
const mockInstanceSettingsApi = vi.hoisted(() => ({
  getGeneral: vi.fn(),
  updateGeneral: vi.fn(),
  getSystemMemory: vi.fn(),
  getRunAdmissionRecommendation: vi.fn(),
  getRunAdmissionStatus: vi.fn(),
}));
const mockNavigateTopLevel = vi.hoisted(() => vi.fn());

vi.mock("@/api/auth", () => ({ authApi: mockAuthApi }));
vi.mock("@/api/access", () => ({
  accessApi: { getCurrentBoardAccess: vi.fn().mockResolvedValue({ isInstanceAdmin: false }) },
}));
vi.mock("@/api/health", () => ({ healthApi: mockHealthApi }));
vi.mock("@/api/instanceSettings", () => ({ instanceSettingsApi: mockInstanceSettingsApi }));
vi.mock("@/lib/browserNavigation", () => ({ navigateTopLevel: mockNavigateTopLevel }));
vi.mock("../context/BreadcrumbContext", () => ({
  useBreadcrumbs: () => ({ setBreadcrumbs: vi.fn() }),
}));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const SELF_HOSTED_HEALTH = {
  status: "ok" as const,
  deploymentMode: "authenticated" as const,
  deploymentExposure: "private" as const,
  authReady: true,
  bootstrapStatus: "ready" as const,
  bootstrapInviteActive: false,
};

const CLOUD_HEALTH = {
  ...SELF_HOSTED_HEALTH,
  cloud: {
    managed: true as const,
    managedBy: "paperclip-cloud" as const,
    stackSlug: "acme",
    cloudBaseUrl: "https://cloud.example.test",
  },
};

describe("InstanceGeneralSettings sign-out", () => {
  let container: HTMLDivElement;
  let root: Root | null;
  let queryClient: QueryClient;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = null;
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    mockInstanceSettingsApi.getGeneral.mockResolvedValue({
      censorUsernameInLogs: false,
      keyboardShortcuts: false,
      feedbackDataSharingPreference: "not_allowed",
      backupRetention: { dailyDays: 7, weeklyWeeks: 4, monthlyMonths: 1 },
    });
    mockInstanceSettingsApi.updateGeneral.mockResolvedValue(undefined);
    mockAuthApi.signOut.mockResolvedValue({ success: true });
  });

  afterEach(() => {
    flushSync(() => root?.unmount());
    queryClient.clear();
    container.remove();
    vi.clearAllMocks();
  });

  async function renderPage(health: typeof SELF_HOSTED_HEALTH | typeof CLOUD_HEALTH) {
    mockHealthApi.get.mockResolvedValue(health);
    queryClient.setQueryData(queryKeys.health, health);
    root = createRoot(container);
    flushSync(() => {
      root?.render(
        <QueryClientProvider client={queryClient}>
          <InstanceGeneralSettings />
        </QueryClientProvider>,
      );
    });
    await vi.waitFor(() => expect(container.textContent).toContain("Who can open GSAM"));
    expect(container.querySelector('[data-slot="card"]')).toBeNull();
  }

  function signOutButton() {
    return Array.from(container.querySelectorAll("button"))
      .find((button) => button.textContent?.trim() === "Sign out");
  }

  it("uses the Cloud-managed top-level logout without calling local auth", async () => {
    await renderPage(CLOUD_HEALTH);

    flushSync(() => signOutButton()?.click());

    await vi.waitFor(() => expect(mockNavigateTopLevel).toHaveBeenCalledOnce());
    expect(mockNavigateTopLevel).toHaveBeenCalledWith("/cloud/logout");
    expect(mockAuthApi.signOut).not.toHaveBeenCalled();
  });

  it("keeps authenticated self-hosted sign-out local and drops the account caches", async () => {
    const invalidateQueries = vi.spyOn(queryClient, "invalidateQueries");
    await renderPage(SELF_HOSTED_HEALTH);
    queryClient.setQueryData(queryKeys.auth.session, { session: { id: "session-1" } });
    queryClient.setQueryData(queryKeys.companies.all, {
      companies: [{ id: "company-a", name: "Account A Co" }],
      unauthorized: false,
    });

    flushSync(() => signOutButton()?.click());

    await vi.waitFor(() => expect(mockAuthApi.signOut).toHaveBeenCalledOnce());
    // Account-scoped entries are cleared outright, not marked stale — a stale
    // entry keeps serving the previous account's data until a refetch succeeds.
    await vi.waitFor(() =>
      expect(queryClient.getQueryData(queryKeys.auth.session)).toBeUndefined(),
    );
    expect(queryClient.getQueryData(queryKeys.companies.all)).toBeUndefined();
    // Health describes the instance, so it is refreshed rather than dropped.
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: queryKeys.health });
    expect(queryClient.getQueryData(queryKeys.health)).toEqual(SELF_HOSTED_HEALTH);
    expect(mockNavigateTopLevel).not.toHaveBeenCalled();
  });

  it("shows a current sign-out failure instead of a stale settings error", async () => {
    mockInstanceSettingsApi.updateGeneral.mockRejectedValue(new Error("Settings update failed"));
    mockAuthApi.signOut.mockRejectedValue(new Error("Sign-out request failed"));
    await renderPage(SELF_HOSTED_HEALTH);

    const censorToggle = container.querySelector<HTMLButtonElement>(
      '[aria-label="Hide your computer username in logs"]',
    );
    flushSync(() => censorToggle?.click());
    await vi.waitFor(() => expect(container.textContent).toContain("Settings update failed"));

    flushSync(() => signOutButton()?.click());

    await vi.waitFor(() => expect(container.textContent).toContain("Sign-out request failed"));
    expect(container.textContent).not.toContain("Settings update failed");
  });

  it("clears a stale sign-out failure after a settings update succeeds", async () => {
    mockAuthApi.signOut.mockRejectedValue(new Error("Sign-out request failed"));
    await renderPage(SELF_HOSTED_HEALTH);

    flushSync(() => signOutButton()?.click());
    await vi.waitFor(() => expect(container.textContent).toContain("Sign-out request failed"));

    const censorToggle = container.querySelector<HTMLButtonElement>(
      '[aria-label="Hide your computer username in logs"]',
    );
    flushSync(() => censorToggle?.click());

    await vi.waitFor(() => expect(mockInstanceSettingsApi.updateGeneral).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(container.textContent).not.toContain("Sign-out request failed"));
  });

  it("disables settings changes while sign-out is pending", async () => {
    let resolveSignOut: ((result: { success: boolean }) => void) | undefined;
    mockAuthApi.signOut.mockImplementation(
      () => new Promise<{ success: boolean }>((resolve) => {
        resolveSignOut = resolve;
      }),
    );
    await renderPage(SELF_HOSTED_HEALTH);

    const censorToggle = container.querySelector<HTMLButtonElement>(
      '[aria-label="Hide your computer username in logs"]',
    );
    flushSync(() => signOutButton()?.click());
    await vi.waitFor(() => expect(mockAuthApi.signOut).toHaveBeenCalledOnce());

    expect(censorToggle?.disabled).toBe(true);
    flushSync(() => censorToggle?.click());
    expect(mockInstanceSettingsApi.updateGeneral).not.toHaveBeenCalled();

    resolveSignOut?.({ success: true });
    await vi.waitFor(() => expect(censorToggle?.disabled).toBe(false));
  });

  it("disables sign-out while a settings update is pending", async () => {
    let resolveSettings: (() => void) | undefined;
    mockInstanceSettingsApi.updateGeneral.mockImplementation(
      () => new Promise<void>((resolve) => {
        resolveSettings = resolve;
      }),
    );
    await renderPage(SELF_HOSTED_HEALTH);

    const censorToggle = container.querySelector<HTMLButtonElement>(
      '[aria-label="Hide your computer username in logs"]',
    );
    flushSync(() => censorToggle?.click());
    await vi.waitFor(() => expect(mockInstanceSettingsApi.updateGeneral).toHaveBeenCalledOnce());

    expect(signOutButton()?.disabled).toBe(true);
    flushSync(() => signOutButton()?.click());
    expect(mockAuthApi.signOut).not.toHaveBeenCalled();

    resolveSettings?.();
    await vi.waitFor(() => expect(signOutButton()?.disabled).toBe(false));
  });
});

describe("InstanceGeneralSettings operator-hidden sections", () => {
  let container: HTMLDivElement;
  let root: Root | null;
  let queryClient: QueryClient;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = null;
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    mockInstanceSettingsApi.getGeneral.mockResolvedValue({
      censorUsernameInLogs: false,
      keyboardShortcuts: false,
      feedbackDataSharingPreference: "not_allowed",
      backupRetention: { dailyDays: 7, weeklyWeeks: 4, monthlyMonths: 1 },
    });
  });

  afterEach(() => {
    flushSync(() => root?.unmount());
    queryClient.clear();
    container.remove();
    vi.clearAllMocks();
  });

  async function renderPage(health: Record<string, unknown>) {
    mockHealthApi.get.mockResolvedValue(health);
    queryClient.setQueryData(queryKeys.health, health);
    root = createRoot(container);
    flushSync(() => {
      root?.render(
        <QueryClientProvider client={queryClient}>
          <InstanceGeneralSettings />
        </QueryClientProvider>,
      );
    });
    await vi.waitFor(() => expect(container.textContent).toContain("How long backups are kept"));
  }

  it("hides an operator-hidden field-backed section and a UI-only section", async () => {
    await renderPage({
      ...SELF_HOSTED_HEALTH,
      hiddenSettings: [
        "instance.general.censorUsernameInLogs",
        "instance.general.deploymentStatus",
      ],
    });

    expect(container.textContent).not.toContain("Hide your computer username in logs");
    expect(container.textContent).not.toContain("Who can open GSAM");
    expect(container.textContent).toContain("How long backups are kept");
    expect(container.textContent).toContain("AI feedback sharing");
    expect(container.textContent).toContain("Sign out");
  });

  it("shows every section when nothing is hidden", async () => {
    await renderPage(SELF_HOSTED_HEALTH);

    expect(container.textContent).toContain("Who can open GSAM");
    expect(container.textContent).toContain("Hide your computer username in logs");
    expect(container.textContent).toContain("How long backups are kept");
  });

  it("saves how long every backup is kept with the rest of the policy", async () => {
    await renderPage(SELF_HOSTED_HEALTH);

    const row = [...container.querySelectorAll("h3")].find((h) => h.textContent === "Every backup")?.parentElement;
    const button = [...(row?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.startsWith("3 days"));
    flushSync(() => button?.click());
    await vi.waitFor(() =>
      expect(mockInstanceSettingsApi.updateGeneral.mock.calls[0]?.[0]).toEqual({
        backupRetention: { hourlyDays: 3, dailyDays: 7, weeklyWeeks: 4, monthlyMonths: 1 },
      }),
    );
  });

  it("renders only the sections a Settings tab asks for", async () => {
    mockHealthApi.get.mockResolvedValue(SELF_HOSTED_HEALTH);
    queryClient.setQueryData(queryKeys.health, SELF_HOSTED_HEALTH);
    root = createRoot(container);
    flushSync(() => {
      root?.render(
        <QueryClientProvider client={queryClient}>
          <InstanceGeneralSettings embedded sections={["backupRetention", "feedbackDataSharingPreference"]} />
        </QueryClientProvider>,
      );
    });
    await vi.waitFor(() => expect(container.textContent).toContain("How long backups are kept"));

    expect(container.textContent).toContain("AI feedback sharing");
    expect(container.textContent).not.toContain("Who can open GSAM");
    expect(container.textContent).not.toContain("Hide your computer username in logs");
    expect(container.textContent).not.toContain("How much agents run at once");
    expect(container.textContent).not.toContain("Sign out");
  });
});

const NO_USAGE_RECOMMENDATION = {
  windowDays: 7,
  current: { maxConcurrentRuns: 4, minAvailableMemoryMb: 3072 },
  suggested: { maxConcurrentRuns: 26, minAvailableMemoryMb: 3072 },
  reasons: ["No runs in the last 7 days; the suggestion uses the RAM rule only."],
  usage: {
    runsStarted: 0,
    peakConcurrentRuns: 0,
    holds: { globalCap: { runs: 0 }, lowMemory: { runs: 0 } },
  },
};

const USAGE_RECOMMENDATION = {
  ...NO_USAGE_RECOMMENDATION,
  suggested: { maxConcurrentRuns: 5, minAvailableMemoryMb: 3072 },
  reasons: [
    "RAM rule: (16384 MB total - 3072 MB floor) / 500 MB per run = 26 runs.",
    "4 runs waited on the run cap while free RAM stayed above the floor; raise the cap by one to 5.",
  ],
  usage: {
    runsStarted: 40,
    peakConcurrentRuns: 4,
    holds: { globalCap: { runs: 4 }, lowMemory: { runs: 0 } },
  },
};

describe("InstanceGeneralSettings run limits (GRE-114)", () => {
  const GB = 1024 * 1024 * 1024;
  let container: HTMLDivElement;
  let root: Root | null;
  let queryClient: QueryClient;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = null;
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    mockInstanceSettingsApi.getGeneral.mockResolvedValue({
      censorUsernameInLogs: false,
      keyboardShortcuts: false,
      feedbackDataSharingPreference: "not_allowed",
      backupRetention: { dailyDays: 7, weeklyWeeks: 4, monthlyMonths: 1 },
      runAdmission: { maxConcurrentRuns: 4, minAvailableMemoryMb: 3072 },
    });
    mockInstanceSettingsApi.updateGeneral.mockResolvedValue(undefined);
    mockInstanceSettingsApi.getSystemMemory.mockResolvedValue({
      totalBytes: 16 * GB,
      availableBytes: 5 * GB,
      pressure: "normal",
    });
    mockInstanceSettingsApi.getRunAdmissionStatus.mockResolvedValue({
      maxConcurrentRuns: 4,
      source: "saved",
      defaultMaxConcurrentRuns: 6,
      running: 0,
      queued: 0,
    });
    mockInstanceSettingsApi.getRunAdmissionRecommendation.mockResolvedValue(NO_USAGE_RECOMMENDATION);
  });

  afterEach(() => {
    flushSync(() => root?.unmount());
    queryClient.clear();
    container.remove();
    vi.clearAllMocks();
  });

  async function renderPage(health: Record<string, unknown> = SELF_HOSTED_HEALTH) {
    mockHealthApi.get.mockResolvedValue(health);
    queryClient.setQueryData(queryKeys.health, health);
    root = createRoot(container);
    flushSync(() => {
      root?.render(
        <QueryClientProvider client={queryClient}>
          <InstanceGeneralSettings />
        </QueryClientProvider>,
      );
    });
    await vi.waitFor(() => expect(container.textContent).toContain("How much agents run at once"));
  }

  function inputLabelled(label: string) {
    const labelEl = Array.from(container.querySelectorAll("label"))
      .find((el) => el.textContent === label);
    return container.querySelector<HTMLInputElement>(`#${CSS.escape(labelEl?.getAttribute("for") ?? "")}`)!;
  }

  function typeInto(input: HTMLInputElement, value: string) {
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    flushSync(() => {
      setValue.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  function buttonNamed(name: string) {
    return Array.from(container.querySelectorAll("button"))
      .find((button) => button.textContent?.trim() === name);
  }

  it("shows the saved values, machine memory, and the suggested cap", async () => {
    await renderPage();

    expect(inputLabelled("Max agents running at once").value).toBe("4");
    expect(inputLabelled("Memory to keep free (MB)").value).toBe("3072");
    await vi.waitFor(() => expect(container.textContent).toContain("Total RAM 16 GB"));
    expect(container.textContent).toContain("Available now 5 GB");
    // (16384 - 3072) / 500 = 26.6
    expect(container.textContent).toContain(
      "16 GB machine minus 3 GB floor, about 500 MB per run: suggested 26 runs",
    );
  });

  it("sends every field when only the cap changes", async () => {
    await renderPage();
    const save = buttonNamed("Save run limits")!;
    expect(save.disabled).toBe(true);

    typeInto(inputLabelled("Max agents running at once"), "8");
    expect(save.disabled).toBe(false);
    flushSync(() => save.click());

    await vi.waitFor(() => expect(mockInstanceSettingsApi.updateGeneral).toHaveBeenCalledOnce());
    expect(mockInstanceSettingsApi.updateGeneral.mock.calls[0]?.[0]).toEqual({
      runAdmission: { maxConcurrentRuns: 8, minAvailableMemoryMb: 3072, minFreeDiskGb: 20 },
    });
  });

  it("sends every field when only the RAM floor changes", async () => {
    await renderPage();

    typeInto(inputLabelled("Memory to keep free (MB)"), "0");
    flushSync(() => buttonNamed("Save run limits")!.click());

    await vi.waitFor(() => expect(mockInstanceSettingsApi.updateGeneral).toHaveBeenCalledOnce());
    expect(mockInstanceSettingsApi.updateGeneral.mock.calls[0]?.[0]).toEqual({
      runAdmission: { maxConcurrentRuns: 4, minAvailableMemoryMb: 0, minFreeDiskGb: 20 },
    });
  });

  it("edits the disk floor, defaulting to 20 GB, and 0 turns it off (GRE-207)", async () => {
    await renderPage();
    expect(inputLabelled("Disk space to keep free (GB)").value).toBe("20");

    typeInto(inputLabelled("Disk space to keep free (GB)"), "0");
    flushSync(() => buttonNamed("Save run limits")!.click());

    await vi.waitFor(() => expect(mockInstanceSettingsApi.updateGeneral).toHaveBeenCalledOnce());
    expect(mockInstanceSettingsApi.updateGeneral.mock.calls[0]?.[0]).toEqual({
      runAdmission: { maxConcurrentRuns: 4, minAvailableMemoryMb: 3072, minFreeDiskGb: 0 },
    });
  });

  it("uses the defaults when nothing is stored and fills in the suggestion", async () => {
    mockInstanceSettingsApi.getGeneral.mockResolvedValue({
      censorUsernameInLogs: false,
      keyboardShortcuts: false,
      feedbackDataSharingPreference: "not_allowed",
      backupRetention: { dailyDays: 7, weeklyWeeks: 4, monthlyMonths: 1 },
    });
    await renderPage();
    expect(inputLabelled("Max agents running at once").value).toBe("6");
    expect(inputLabelled("Memory to keep free (MB)").value).toBe("2048");

    await vi.waitFor(() => expect(buttonNamed("Use suggested")).toBeDefined());
    flushSync(() => buttonNamed("Use suggested")!.click());
    expect(inputLabelled("Max agents running at once").value).toBe("28");
  });

  it("starts at the install cap, and saving another limit does not pin it (GRE-6094)", async () => {
    mockInstanceSettingsApi.getGeneral.mockResolvedValue({
      censorUsernameInLogs: false,
      keyboardShortcuts: false,
      feedbackDataSharingPreference: "not_allowed",
      backupRetention: { dailyDays: 7, weeklyWeeks: 4, monthlyMonths: 1 },
    });
    mockInstanceSettingsApi.getRunAdmissionStatus.mockResolvedValue({
      maxConcurrentRuns: 2,
      source: "install",
      defaultMaxConcurrentRuns: 2,
      running: 2,
      queued: 1,
    });
    await renderPage();
    await vi.waitFor(() => expect(inputLabelled("Max agents running at once").value).toBe("2"));
    expect(container.textContent).toContain("Default 2.");

    typeInto(inputLabelled("Memory to keep free (MB)"), "1024");
    flushSync(() => buttonNamed("Save run limits")!.click());
    await vi.waitFor(() => expect(mockInstanceSettingsApi.updateGeneral).toHaveBeenCalledOnce());
    expect(mockInstanceSettingsApi.updateGeneral.mock.calls[0]?.[0]).toEqual({
      runAdmission: { minAvailableMemoryMb: 1024, minFreeDiskGb: 20 },
    });
  });

  it("shows how many runs are running and waiting (GRE-6094)", async () => {
    mockInstanceSettingsApi.getRunAdmissionStatus.mockResolvedValue({
      maxConcurrentRuns: 1,
      source: "saved",
      defaultMaxConcurrentRuns: 2,
      running: 1,
      queued: 2,
    });
    await renderPage();
    await vi.waitFor(() =>
      expect(container.querySelector('[data-testid="run-queue-status"]')?.textContent).toBe(
        "Running now 1 of 1 · Waiting 2",
      ),
    );
  });

  it("blocks saving an out-of-range cap", async () => {
    await renderPage();

    typeInto(inputLabelled("Max agents running at once"), "0");

    expect(container.textContent).toContain("Enter a whole number from 1 to 1000.");
    expect(buttonNamed("Save run limits")!.disabled).toBe(true);
  });

  it("still lets the limits be edited when machine memory cannot be read", async () => {
    mockInstanceSettingsApi.getSystemMemory.mockRejectedValue(new Error("nope"));
    await renderPage();

    await vi.waitFor(() =>
      expect(container.textContent).toContain("Machine memory is not available, so no cap is suggested."),
    );
    typeInto(inputLabelled("Max agents running at once"), "3");
    expect(buttonNamed("Save run limits")!.disabled).toBe(false);
  });

  it("hides the section when the operator hides run limits", async () => {
    mockHealthApi.get.mockResolvedValue({
      ...SELF_HOSTED_HEALTH,
      hiddenSettings: ["instance.general.runAdmission"],
    });
    queryClient.setQueryData(queryKeys.health, {
      ...SELF_HOSTED_HEALTH,
      hiddenSettings: ["instance.general.runAdmission"],
    });
    root = createRoot(container);
    flushSync(() => {
      root?.render(
        <QueryClientProvider client={queryClient}>
          <InstanceGeneralSettings />
        </QueryClientProvider>,
      );
    });
    await vi.waitFor(() => expect(container.textContent).toContain("How long backups are kept"));
    expect(container.textContent).not.toContain("How much agents run at once");
  });
});

describe("InstanceGeneralSettings usage recommendation (GRE-117)", () => {
  const GB = 1024 * 1024 * 1024;
  let container: HTMLDivElement;
  let root: Root | null;
  let queryClient: QueryClient;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = null;
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    mockInstanceSettingsApi.getGeneral.mockResolvedValue({
      censorUsernameInLogs: false,
      keyboardShortcuts: false,
      feedbackDataSharingPreference: "not_allowed",
      backupRetention: { dailyDays: 7, weeklyWeeks: 4, monthlyMonths: 1 },
      runAdmission: { maxConcurrentRuns: 4, minAvailableMemoryMb: 3072 },
    });
    mockInstanceSettingsApi.updateGeneral.mockResolvedValue(undefined);
    mockInstanceSettingsApi.getSystemMemory.mockResolvedValue({
      totalBytes: 16 * GB,
      availableBytes: 5 * GB,
      pressure: "normal",
    });
    mockInstanceSettingsApi.getRunAdmissionStatus.mockResolvedValue({
      maxConcurrentRuns: 4,
      source: "saved",
      defaultMaxConcurrentRuns: 6,
      running: 0,
      queued: 0,
    });
  });

  afterEach(() => {
    flushSync(() => root?.unmount());
    queryClient.clear();
    container.remove();
    vi.clearAllMocks();
  });

  async function renderPage() {
    mockHealthApi.get.mockResolvedValue(SELF_HOSTED_HEALTH);
    queryClient.setQueryData(queryKeys.health, SELF_HOSTED_HEALTH);
    root = createRoot(container);
    flushSync(() => {
      root?.render(
        <QueryClientProvider client={queryClient}>
          <InstanceGeneralSettings />
        </QueryClientProvider>,
      );
    });
    await vi.waitFor(() => expect(container.textContent).toContain("How much agents run at once"));
  }

  function box() {
    return container.querySelector<HTMLElement>('[data-testid="run-admission-recommendation"]');
  }

  function applyButton() {
    return Array.from(box()?.querySelectorAll("button") ?? [])
      .find((button) => button.textContent?.trim() === "Apply");
  }

  it("shows suggested vs current and the reasons, and saves only on Apply", async () => {
    mockInstanceSettingsApi.getRunAdmissionRecommendation.mockResolvedValue(USAGE_RECOMMENDATION);
    await renderPage();

    await vi.waitFor(() => expect(box()).not.toBeNull());
    const text = box()!.textContent ?? "";
    expect(text).toContain("Recommended from your usage");
    const capRow = Array.from(box()!.querySelectorAll("tbody tr"))
      .find((row) => row.querySelector("th")?.textContent === "Max agents running at once");
    expect(Array.from(capRow!.querySelectorAll("td")).map((cell) => cell.textContent)).toEqual(["4", "5"]);
    expect(text).toContain("raise the cap by one to 5.");
    // The reasons carry the raw formula, so they sit behind a closed disclosure.
    const working = box()!.querySelector<HTMLDetailsElement>('[data-testid="run-admission-working"]');
    expect(working?.open).toBe(false);
    expect(working?.querySelector("summary")?.textContent).toBe("Show working");
    expect(working?.textContent).toContain("RAM rule: (16384 MB total");
    expect(mockInstanceSettingsApi.updateGeneral).not.toHaveBeenCalled();
    // With usage, the raw RAM rule is information only: no one-tap jump to it.
    expect(Array.from(container.querySelectorAll("button")).some((button) => button.textContent?.trim() === "Use suggested")).toBe(false);

    flushSync(() => applyButton()!.click());

    await vi.waitFor(() => expect(mockInstanceSettingsApi.updateGeneral).toHaveBeenCalledOnce());
    expect(mockInstanceSettingsApi.updateGeneral.mock.calls[0]?.[0]).toEqual({
      runAdmission: { maxConcurrentRuns: 5, minAvailableMemoryMb: 3072, minFreeDiskGb: 20 },
    });
    const capLabel = Array.from(container.querySelectorAll("label"))
      .find((el) => el.textContent === "Max agents running at once");
    expect(container.querySelector<HTMLInputElement>(`#${CSS.escape(capLabel!.getAttribute("for")!)}`)!.value)
      .toBe("5");
  });

  it("shows times in the working as British dates, not ISO strings", async () => {
    const iso = "2026-09-30T22:36:35.041Z";
    mockInstanceSettingsApi.getRunAdmissionRecommendation.mockResolvedValue({
      ...USAGE_RECOMMENDATION,
      reasons: [
        ...USAGE_RECOMMENDATION.reasons,
        `Hold reasons are counted since ${iso} (server start or window start, whichever is later).`,
      ],
    });
    await renderPage();

    await vi.waitFor(() => expect(box()).not.toBeNull());
    const text = box()!.textContent ?? "";
    expect(text).not.toContain(iso);
    expect(text).toContain(`Hold reasons are counted since ${formatDateTime(iso)} (server start`);
  });

  it("shows only the RAM-based suggestion when there is no usage data yet", async () => {
    mockInstanceSettingsApi.getRunAdmissionRecommendation.mockResolvedValue(NO_USAGE_RECOMMENDATION);
    await renderPage();

    await vi.waitFor(() =>
      expect(container.textContent).toContain(
        "16 GB machine minus 3 GB floor, about 500 MB per run: suggested 26 runs",
      ),
    );
    await vi.waitFor(() =>
      expect(mockInstanceSettingsApi.getRunAdmissionRecommendation).toHaveBeenCalled(),
    );
    expect(box()).toBeNull();
    expect(container.textContent).not.toContain("Recommended from your usage");
  });

  it("falls back to the RAM-based suggestion when the recommendation cannot load", async () => {
    mockInstanceSettingsApi.getRunAdmissionRecommendation.mockRejectedValue(new Error("nope"));
    await renderPage();

    await vi.waitFor(() => expect(container.textContent).toContain("suggested 26 runs"));
    expect(box()).toBeNull();
  });
});

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { PatchInstanceGeneralSettings, BackupRetentionPolicy, StrategyBoardEmailSettings } from "@greatstone/shared";
import {
  HOURLY_RETENTION_PRESETS,
  DAILY_RETENTION_PRESETS,
  WEEKLY_RETENTION_PRESETS,
  MONTHLY_RETENTION_PRESETS,
  DEFAULT_BACKUP_RETENTION,
  DEFAULT_STRATEGY_BOARD_EMAIL_SETTINGS,
} from "@greatstone/shared";
import { LogOut, SlidersHorizontal } from "lucide-react";
import { healthApi } from "@/api/health";
import { instanceSettingsApi } from "@/api/instanceSettings";
import { ModeBadge } from "@/components/access/ModeBadge";
import { AiAccessRouteSection } from "@/components/AiAccessRouteSection";
import { RunAdmissionSettingsSection } from "@/components/RunAdmissionSettingsSection";
import { Button } from "../components/ui/button";
import { useBreadcrumbs } from "../context/BreadcrumbContext";
import { queryKeys } from "../lib/queryKeys";
import { ToggleSwitch } from "@/components/ui/toggle-switch";
import { cn } from "../lib/utils";
import { useSignOut } from "@/hooks/useSignOut";
import { ErrorState } from "@/components/ErrorState";
import { VoiceCallSettingsSection } from "@/components/VoiceCallSettingsSection";

const FEEDBACK_TERMS_URL = import.meta.env.VITE_FEEDBACK_TERMS_URL?.trim() || null;

/** Section names match their `instance.general.*` hidden-setting keys. */
export type InstanceGeneralSection =
  | "deploymentStatus"
  | "censorUsernameInLogs"
  | "requireTwoStepSignIn"
  | "runAdmission"
  | "backupRetention"
  | "feedbackDataSharingPreference"
  | "aiAccessRoute"
  | "voiceCalls"
  | "teamCatalogFilter"
  | "teamCatalogAddMode"
  | "strategyBoardEmail"
  | "signOut";

const STRATEGY_BOARD_EMAIL_TOGGLES: Array<{ key: keyof StrategyBoardEmailSettings; title: string; description: string }> = [
  { key: "meetingReminders", title: "Meeting reminders", description: "Each KPI owner, before the board meeting: readings and actions due." },
  { key: "slippageAlerts", title: "Slippage alerts", description: "The chair, once each time a KPI turns red." },
  { key: "whyRequests", title: "\"Why?\" requests", description: "The KPI owner, when the board asks why a KPI slipped." },
];

export function InstanceGeneralSettings({
  embedded = false,
  sections,
}: {
  embedded?: boolean;
  /** Render only these sections (Settings spreads them across its tabs). All when omitted. */
  sections?: readonly InstanceGeneralSection[];
}) {
  const { setBreadcrumbs } = useBreadcrumbs();
  const queryClient = useQueryClient();
  const [actionError, setActionError] = useState<string | null>(null);

  const signOutMutation = useSignOut();

  useEffect(() => {
    if (embedded) return;
    setBreadcrumbs([
      { label: "Settings", href: "/company/settings" },
      { label: "General" },
    ]);
  }, [embedded, setBreadcrumbs]);

  const generalQuery = useQuery({
    queryKey: queryKeys.instance.generalSettings,
    queryFn: () => instanceSettingsApi.getGeneral(),
  });
  const healthQuery = useQuery({
    queryKey: queryKeys.health,
    queryFn: () => healthApi.get(),
    retry: false,
  });

  const updateGeneralMutation = useMutation({
    mutationFn: instanceSettingsApi.updateGeneral,
    onMutate: () => {
      setActionError(null);
      signOutMutation.reset();
    },
    onSuccess: async () => {
      setActionError(null);
      signOutMutation.reset();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.instance.generalSettings }),
        queryClient.invalidateQueries({ queryKey: queryKeys.instance.runAdmissionRecommendation }),
        queryClient.invalidateQueries({ queryKey: queryKeys.instance.runAdmissionStatus }),
      ]);
    },
    onError: (error) => {
      setActionError(error instanceof Error ? error.message : "Your settings were not saved. Try again.");
    },
  });

  if (generalQuery.isLoading || healthQuery.isLoading) {
    return <div className="text-sm text-muted-foreground">Loading general settings...</div>;
  }

  if (generalQuery.error) {
    return (
      <ErrorState
        error={generalQuery.error}
        title="Settings did not load"
        onRetry={() => void generalQuery.refetch()}
        retrying={generalQuery.isFetching}
      />
    );
  }

  const censorUsernameInLogs = generalQuery.data?.censorUsernameInLogs === true;
  const requireTwoStepSignIn = generalQuery.data?.requireTwoStepSignIn === true;
  const greatstoneTeamsOnly = generalQuery.data?.teamCatalogFilter === "greatstone";
  const askGreatstoneToAdd = generalQuery.data?.teamCatalogAddMode === "request";
  const feedbackDataSharingPreference = generalQuery.data?.feedbackDataSharingPreference ?? "prompt";
  const backupRetention: BackupRetentionPolicy = generalQuery.data?.backupRetention ?? DEFAULT_BACKUP_RETENTION;
  const hourlyDays = backupRetention.hourlyDays ?? backupRetention.dailyDays;
  const hiddenSettings = new Set(healthQuery.data?.hiddenSettings ?? []);
  const shows = (section: InstanceGeneralSection) =>
    !hiddenSettings.has(`instance.general.${section}`) && (!sections || sections.includes(section));
  const showDeploymentStatus = shows("deploymentStatus");
  const showCensorUsernameInLogs = shows("censorUsernameInLogs");
  // Only meaningful where people sign in with a password.
  const showRequireTwoStep = shows("requireTwoStepSignIn") && healthQuery.data?.deploymentMode === "authenticated";
  const showBackupRetention = shows("backupRetention");
  const showRunAdmission = shows("runAdmission");
  const showFeedbackDataSharing = shows("feedbackDataSharingPreference");
  const showAiAccessRoute = shows("aiAccessRoute");
  const showVoiceCalls = shows("voiceCalls");
  const showTeamCatalogFilter = shows("teamCatalogFilter");
  const showTeamCatalogAddMode = shows("teamCatalogAddMode");
  const showStrategyBoardEmail = shows("strategyBoardEmail");
  const boardEmail = generalQuery.data?.strategyBoardEmail ?? DEFAULT_STRATEGY_BOARD_EMAIL_SETTINGS;
  const showSignOut = shows("signOut");
  const visibleTopics = [
    ...(showCensorUsernameInLogs ? ["log display"] : []),
    ...(showRunAdmission ? ["run limits"] : []),
    ...(showBackupRetention ? ["backup retention"] : []),
    ...(showFeedbackDataSharing ? ["data sharing"] : []),
  ];
  const topicSummary = visibleTopics.length > 2
    ? `${visibleTopics.slice(0, -1).join(", ")}, and ${visibleTopics[visibleTopics.length - 1]}`
    : visibleTopics.join(" and ");
  const visibleActionError = signOutMutation.error instanceof Error
    ? signOutMutation.error.message
    : signOutMutation.error
      ? "We could not sign you out. Try again."
      : actionError;

  return (
    <div className={embedded ? "space-y-8" : "max-w-4xl space-y-8"}>
      {!embedded ? (
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="h-5 w-5 text-muted-foreground" />
            <h1 className="text-lg font-semibold">General</h1>
          </div>
          <p className="text-sm text-muted-foreground">
            Configure instance-wide preferences
            {visibleTopics.length > 0 ? <> including {topicSummary}</> : null}.
          </p>
        </div>
      ) : null}

      {visibleActionError && (
        <div className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          {visibleActionError}
        </div>
      )}

      {showDeploymentStatus && (
      <section>
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold">Who can open GSAM</h2>
            <ModeBadge
              deploymentMode={healthQuery.data?.deploymentMode}
              deploymentExposure={healthQuery.data?.deploymentExposure}
            />
          </div>
          <div className="text-sm text-muted-foreground">
            {healthQuery.data?.deploymentMode === "local_trusted"
              ? "Anyone using this computer can open GSAM without signing in. Best when only you use it."
              : healthQuery.data?.deploymentExposure === "public"
                ? "Everyone must sign in. GSAM can be reached from the internet."
                : "Everyone must sign in. GSAM can only be reached from your own network, such as the office or a private VPN."}
          </div>
          <div className="grid gap-3 md:grid-cols-3">
            <StatusBox
              label="Sign-in"
              value={healthQuery.data?.authReady ? "Ready" : "Not ready"}
            />
            <StatusBox
              label="First-time setup"
              value={healthQuery.data?.bootstrapStatus === "bootstrap_pending" ? "Setup required" : "Ready"}
            />
            <StatusBox
              label="Setup invite"
              value={healthQuery.data?.bootstrapInviteActive ? "Active" : "None"}
            />
          </div>
        </div>
      </section>
      )}

      {showRequireTwoStep && (
      <section>
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1.5">
            <h2 className="text-sm font-semibold">Require two-step sign-in for everyone</h2>
            <p className="max-w-2xl text-sm text-muted-foreground">
              Everyone who signs in with a password must also use a code from an authenticator app. People without it
              are asked to set it up before they can do anything else, and nobody can turn it off. Turn it on for
              yourself in your profile first. If someone loses their phone, reset it for them under Members.
            </p>
          </div>
          <ToggleSwitch
            checked={requireTwoStepSignIn}
            onCheckedChange={() => updateGeneralMutation.mutate({ requireTwoStepSignIn: !requireTwoStepSignIn })}
            disabled={updateGeneralMutation.isPending || signOutMutation.isPending}
            aria-label="Require two-step sign-in for everyone"
          />
        </div>
      </section>
      )}

      {showCensorUsernameInLogs && (
      <section>
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1.5">
            <h2 className="text-sm font-semibold">Hide your computer username in logs</h2>
            <p className="max-w-2xl text-sm text-muted-foreground">
              Hides your computer's username in the file paths agents print while they work. A username written on its
              own, outside a file path, still shows in the live view. Off by default.
            </p>
          </div>
          <ToggleSwitch
            checked={censorUsernameInLogs}
            onCheckedChange={() => updateGeneralMutation.mutate({ censorUsernameInLogs: !censorUsernameInLogs })}
            disabled={updateGeneralMutation.isPending || signOutMutation.isPending}
            aria-label="Hide your computer username in logs"
          />
        </div>
      </section>
      )}

      {showTeamCatalogFilter && (
      <section>
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1.5">
            <h2 className="text-sm font-semibold">Show only Greatstone teams</h2>
            <p className="max-w-2xl text-sm text-muted-foreground">
              Team Catalogue and the new-company flow offer only teams made by Greatstone. Other teams, such as
              the engineering teams, are hidden and cannot be installed. On by default.
            </p>
          </div>
          <ToggleSwitch
            checked={greatstoneTeamsOnly}
            onCheckedChange={() =>
              updateGeneralMutation.mutate({ teamCatalogFilter: greatstoneTeamsOnly ? "all" : "greatstone" })
            }
            disabled={updateGeneralMutation.isPending || signOutMutation.isPending}
            aria-label="Show only Greatstone teams"
          />
        </div>
      </section>
      )}

      {showTeamCatalogAddMode && (
      <section>
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1.5">
            <h2 className="text-sm font-semibold">Ask Greatstone to add teams</h2>
            <p className="max-w-2xl text-sm text-muted-foreground">
              Team Catalogue shows "Ask Greatstone to add" in place of Install. The button makes an approval card
              for the board and installs nothing. On by default.
            </p>
          </div>
          <ToggleSwitch
            checked={askGreatstoneToAdd}
            onCheckedChange={() =>
              updateGeneralMutation.mutate({ teamCatalogAddMode: askGreatstoneToAdd ? "install" : "request" })
            }
            disabled={updateGeneralMutation.isPending || signOutMutation.isPending}
            aria-label="Ask Greatstone to add teams"
          />
        </div>
      </section>
      )}

      {showStrategyBoardEmail && (
      <section className="space-y-3">
        <div className="space-y-1.5">
          <h2 className="text-sm font-semibold">Board email</h2>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Which board alerts the board secretary also sends by email. Needs the board control panel switch and a
            secretary inbox on the Board page. Off keeps that alert in the app only.
          </p>
        </div>
        {STRATEGY_BOARD_EMAIL_TOGGLES.map((toggle) => (
          <div key={toggle.key} className="flex items-start justify-between gap-4">
            <div className="space-y-0.5">
              <p className="text-sm font-medium">{toggle.title}</p>
              <p className="text-xs text-muted-foreground">{toggle.description}</p>
            </div>
            <ToggleSwitch
              checked={boardEmail[toggle.key]}
              onCheckedChange={() =>
                updateGeneralMutation.mutate({ strategyBoardEmail: { ...boardEmail, [toggle.key]: !boardEmail[toggle.key] } })
              }
              disabled={updateGeneralMutation.isPending || signOutMutation.isPending}
              aria-label={`Board email: ${toggle.title}`}
            />
          </div>
        ))}
      </section>
      )}

      {showRunAdmission && (
        <RunAdmissionSettingsSection
          runAdmission={generalQuery.data?.runAdmission}
          disabled={updateGeneralMutation.isPending || signOutMutation.isPending}
          onSave={(runAdmission) => updateGeneralMutation.mutate({ runAdmission })}
        />
      )}

      {showBackupRetention && (
      <section>
        <div className="space-y-5">
          <div className="space-y-1.5">
            <h2 className="text-sm font-semibold">How long backups are kept</h2>
            <p className="max-w-2xl text-sm text-muted-foreground">
              GSAM backs up your data about once an hour. Every backup is kept for the first
              window below. After that, one backup a day, then one a week and then one a month are kept.
            </p>
          </div>

          <div className="space-y-1.5">
            <h3 className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Every backup</h3>
            <div className="flex flex-wrap gap-2">
              {HOURLY_RETENTION_PRESETS.map((days) => {
                const active = hourlyDays === days;
                return (
                  <button
                    key={days}
                    type="button"
                    disabled={updateGeneralMutation.isPending || signOutMutation.isPending}
                    className={cn(
                      "rounded-lg border px-3 py-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60",
                      active
                        ? "border-foreground bg-accent text-foreground"
                        : "border-border bg-background hover:bg-accent/50",
                    )}
                    onClick={() =>
                      updateGeneralMutation.mutate({
                        backupRetention: { ...backupRetention, hourlyDays: days },
                      })
                    }
                  >
                    <div className="text-sm font-medium">{days} days</div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <h3 className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Daily</h3>
            <div className="flex flex-wrap gap-2">
              {DAILY_RETENTION_PRESETS.map((days) => {
                const active = backupRetention.dailyDays === days;
                return (
                  <button
                    key={days}
                    type="button"
                    disabled={updateGeneralMutation.isPending || signOutMutation.isPending}
                    className={cn(
                      "rounded-lg border px-3 py-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60",
                      active
                        ? "border-foreground bg-accent text-foreground"
                        : "border-border bg-background hover:bg-accent/50",
                    )}
                    onClick={() =>
                      updateGeneralMutation.mutate({
                        backupRetention: { ...backupRetention, dailyDays: days },
                      })
                    }
                  >
                    <div className="text-sm font-medium">{days} days</div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <h3 className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Weekly</h3>
            <div className="flex flex-wrap gap-2">
              {WEEKLY_RETENTION_PRESETS.map((weeks) => {
                const active = backupRetention.weeklyWeeks === weeks;
                const label = weeks === 1 ? "1 week" : `${weeks} weeks`;
                return (
                  <button
                    key={weeks}
                    type="button"
                    disabled={updateGeneralMutation.isPending || signOutMutation.isPending}
                    className={cn(
                      "rounded-lg border px-3 py-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60",
                      active
                        ? "border-foreground bg-accent text-foreground"
                        : "border-border bg-background hover:bg-accent/50",
                    )}
                    onClick={() =>
                      updateGeneralMutation.mutate({
                        backupRetention: { ...backupRetention, weeklyWeeks: weeks },
                      })
                    }
                  >
                    <div className="text-sm font-medium">{label}</div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <h3 className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Monthly</h3>
            <div className="flex flex-wrap gap-2">
              {MONTHLY_RETENTION_PRESETS.map((months) => {
                const active = backupRetention.monthlyMonths === months;
                const label = months === 1 ? "1 month" : `${months} months`;
                return (
                  <button
                    key={months}
                    type="button"
                    disabled={updateGeneralMutation.isPending || signOutMutation.isPending}
                    className={cn(
                      "rounded-lg border px-3 py-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60",
                      active
                        ? "border-foreground bg-accent text-foreground"
                        : "border-border bg-background hover:bg-accent/50",
                    )}
                    onClick={() =>
                      updateGeneralMutation.mutate({
                        backupRetention: { ...backupRetention, monthlyMonths: months },
                      })
                    }
                  >
                    <div className="text-sm font-medium">{label}</div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </section>
      )}

      {showFeedbackDataSharing && (
      <section>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <h2 className="text-sm font-semibold">AI feedback sharing</h2>
            <p className="max-w-2xl text-sm text-muted-foreground">
              Choose whether a thumbs up or thumbs down vote may also share the AI output you
              voted on outside this server. Votes are always saved here.
            </p>
            {FEEDBACK_TERMS_URL ? (
              <a
                href={FEEDBACK_TERMS_URL}
                target="_blank"
                rel="noreferrer"
                className="inline-flex text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground"
              >
                Read our terms of service
              </a>
            ) : null}
          </div>
          {feedbackDataSharingPreference === "prompt" ? (
            <div className="rounded-lg bg-accent/20 px-3 py-2 text-sm text-muted-foreground">
              No default is saved yet. The next thumbs up or thumbs down choice will ask once and
              then save the answer here.
            </div>
          ) : null}
          <div className="flex flex-wrap gap-2">
            {[
              {
                value: "allowed",
                label: "Always allow",
                description: "Share voted AI outputs automatically.",
              },
              {
                value: "not_allowed",
                label: "Don't allow",
                description: "Keep voted AI outputs local only.",
              },
            ].map((option) => {
              const active = feedbackDataSharingPreference === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  disabled={updateGeneralMutation.isPending || signOutMutation.isPending}
                  className={cn(
                    "rounded-lg border px-3 py-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60",
                    active
                      ? "border-foreground bg-accent text-foreground"
                      : "border-border bg-background hover:bg-accent/50",
                  )}
                  onClick={() =>
                    updateGeneralMutation.mutate({
                      feedbackDataSharingPreference: option.value as
                        | "allowed"
                        | "not_allowed",
                    })
                  }
                >
                  <div className="text-sm font-medium">{option.label}</div>
                  <div className="text-xs text-muted-foreground">
                    {option.description}
                  </div>
                </button>
              );
            })}
          </div>
          {import.meta.env.DEV ? (
            <p className="text-xs text-muted-foreground">
              To retest the first-use prompt in local dev, remove the{" "}
              <code>feedbackDataSharingPreference</code> key from the{" "}
              <code>instance_settings.general</code> JSON row for this instance, or set it back to{" "}
              <code>"prompt"</code>. Unset and <code>"prompt"</code> both mean no default has been
              chosen yet.
            </p>
          ) : null}
        </div>
      </section>

      )}

      {showAiAccessRoute && (
        <AiAccessRouteSection
          route={generalQuery.data?.aiAccessRoute}
          disabled={updateGeneralMutation.isPending || signOutMutation.isPending}
          onChange={(aiAccessRoute) => updateGeneralMutation.mutate({ aiAccessRoute })}
        />
      )}

      {showVoiceCalls && (
        <VoiceCallSettingsSection
          settings={generalQuery.data?.voiceCalls}
          disabled={updateGeneralMutation.isPending || signOutMutation.isPending}
          onChange={(voiceCalls) => updateGeneralMutation.mutate({ voiceCalls })}
        />
      )}

      {showSignOut && (
      <section>
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1.5">
            <h2 className="text-sm font-semibold">Sign out</h2>
            <p className="max-w-2xl text-sm text-muted-foreground">
              Sign out of this GS Agentic Manager instance. You will be redirected to the login page.
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            disabled={signOutMutation.isPending || updateGeneralMutation.isPending}
            onClick={() => {
              setActionError(null);
              signOutMutation.mutate();
            }}
          >
            <LogOut className="size-4" />
            {signOutMutation.isPending ? "Signing out..." : "Sign out"}
          </Button>
        </div>
      </section>
      )}
    </div>
  );
}

function StatusBox({ label, value }: { label: string; value: string }) {
  return (
    <div className="space-y-1">
      <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className="text-sm font-medium">{value}</div>
    </div>
  );
}

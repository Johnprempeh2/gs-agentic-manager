import { ChangeEvent, useEffect, useState } from "react";
import { useConfirm } from "@/context/ConfirmContext";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type InteractionResolverGovernance,
  type IssueThreadInteractionKind,
} from "@greatstone/shared";
import { useCompany } from "../context/CompanyContext";
import { useBreadcrumbs } from "../context/BreadcrumbContext";
import { useOptionalToastActions } from "../context/ToastContext";
import { useCloudInstance } from "../hooks/useCloudInstance";
import { resolveCompanyArchiveDeparture } from "../lib/company-selection";
import { cloudPortfolioManageUrl } from "../lib/cloudLinks";
import { navigateTopLevel } from "@/lib/browserNavigation";
import { companiesApi } from "../api/companies";
import { assetsApi } from "../api/assets";
import { queryKeys } from "../lib/queryKeys";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { PageTabBar } from "../components/PageTabBar";
import { useHiddenSettings } from "../hooks/useHiddenSettings";
import { SlidersHorizontal } from "lucide-react";
import {
  InteractionGovernancePanel,
  applyGovernanceChange,
  type GovernanceField,
  type GovernanceSelectValue,
} from "../components/InteractionGovernancePanel";
import { CompanyPatternIcon } from "../components/CompanyPatternIcon";
import { CompanyPauseSection } from "../components/CompanyPauseSection";
import {
  Field,
  ToggleField,
} from "../components/agent-config-primitives";
import { InstanceGeneralSettings, type InstanceGeneralSection } from "./InstanceGeneralSettings";
import { SignInActivitySection } from "../components/SignInActivitySection";
import { hourlyRateInputValue, parseHourlyRateInput } from "../lib/minimum-wage";

const SECURITY_SECTIONS: readonly InstanceGeneralSection[] = ["deploymentStatus", "requireTwoStepSignIn", "censorUsernameInLogs"];
const BACKUP_SECTIONS: readonly InstanceGeneralSection[] = ["backupRetention", "feedbackDataSharingPreference"];

const SETTINGS_TABS: ReadonlyArray<{
  value: string;
  label: string;
  /** Set when the tab holds only instance sections, so it can vanish when all are hidden. */
  sections?: readonly InstanceGeneralSection[];
}> = [
  { value: "general", label: "Organisation" },
  { value: "agents", label: "Agents and work" },
  { value: "security", label: "Security", sections: SECURITY_SECTIONS },
  { value: "backups", label: "Backups and data", sections: BACKUP_SECTIONS },
];

export function CompanySettings() {
  const {
    companies,
    selectedCompany,
    selectedCompanyId,
    setSelectedCompanyId
  } = useCompany();
  const { setBreadcrumbs } = useBreadcrumbs();
  const queryClient = useQueryClient();
  const confirmAction = useConfirm();
  const navigate = useNavigate();
  const toastActions = useOptionalToastActions();
  const cloud = useCloudInstance();
  const [searchParams, setSearchParams] = useSearchParams();
  const { hidden: hiddenSettings } = useHiddenSettings();
  // A tab whose sections the operator has all hidden would open empty, so it goes.
  const tabs = SETTINGS_TABS.filter(
    (tab) => !tab.sections || tab.sections.some((section) => !hiddenSettings.has(`instance.general.${section}`)),
  );
  const activeTab = tabs.find((tab) => tab.value === searchParams.get("tab"))?.value ?? "general";
  const handleTabChange = (value: string) => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value === "general") next.delete("tab");
        else next.set("tab", value);
        return next;
      },
      { replace: true },
    );
  };
  // Managed instances derive the task ID prefix from the company name, so a
  // rename here also renumbers the existing task IDs.
  const isCloudManaged = Boolean(cloud);
  // General settings local state
  const [companyName, setCompanyName] = useState("");
  const [description, setDescription] = useState("");
  const [logoUrl, setLogoUrl] = useState("");
  const [logoUploadError, setLogoUploadError] = useState<string | null>(null);
  const [governance, setGovernance] = useState<InteractionResolverGovernance>({});
  const [hourlyRate, setHourlyRate] = useState("");

  // Sync local state from selected company
  useEffect(() => {
    if (!selectedCompany) return;
    setCompanyName(selectedCompany.name);
    setDescription(selectedCompany.description ?? "");
    setLogoUrl(selectedCompany.logoUrl ?? "");
    setGovernance(selectedCompany.interactionResolverGovernance ?? {});
    setHourlyRate(hourlyRateInputValue(selectedCompany.minimumWageHourlyCents));
  }, [selectedCompany]);

  const generalDirty =
    !!selectedCompany &&
    (companyName !== selectedCompany.name ||
      description !== (selectedCompany.description ?? ""));

  const generalMutation = useMutation({
    mutationFn: (data: {
      name: string;
      description: string | null;
    }) => companiesApi.update(selectedCompanyId!, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.companies.all });
      toastActions?.pushToast({ title: "Organisation details saved", tone: "success" });
    }
  });

  const settingsMutation = useMutation({
    mutationFn: (requireApproval: boolean) =>
      companiesApi.update(selectedCompanyId!, {
        requireBoardApprovalForNewAgents: requireApproval
      }),
    onSuccess: (_company, requireApproval) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.companies.all });
      toastActions?.pushToast({
        title: requireApproval ? "New agents now need your approval" : "New agents no longer need approval",
        tone: "success",
      });
    },
    onError: (error) => {
      toastActions?.pushToast({
        title: "Your change was not saved",
        body: error instanceof Error ? error.message : "Try again in a moment.",
        tone: "error",
      });
    }
  });

  const parsedHourlyRate = parseHourlyRateInput(hourlyRate);
  const hourlyRateDirty =
    !!selectedCompany && parsedHourlyRate !== (selectedCompany.minimumWageHourlyCents ?? null);

  const hourlyRateMutation = useMutation({
    mutationFn: (minimumWageHourlyCents: number | null) =>
      companiesApi.update(selectedCompanyId!, { minimumWageHourlyCents }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.companies.all });
      queryClient.invalidateQueries({ queryKey: ["api-equivalent", selectedCompanyId] });
      toastActions?.pushToast({ title: "Hourly wage saved", tone: "success" });
    }
  });

  const governanceMutation = useMutation({
    mutationFn: (next: InteractionResolverGovernance) =>
      companiesApi.update(selectedCompanyId!, { interactionResolverGovernance: next }),
    onSuccess: (company) => {
      setGovernance(company.interactionResolverGovernance ?? {});
      queryClient.invalidateQueries({ queryKey: queryKeys.companies.all });
    }
  });

  function handleGovernanceChange(
    kind: IssueThreadInteractionKind,
    field: GovernanceField,
    value: GovernanceSelectValue,
  ) {
    const next = applyGovernanceChange(governance, kind, field, value);
    setGovernance(next);
    governanceMutation.mutate(next);
  }

  const syncLogoState = (nextLogoUrl: string | null) => {
    setLogoUrl(nextLogoUrl ?? "");
    void queryClient.invalidateQueries({ queryKey: queryKeys.companies.all });
  };

  const logoUploadMutation = useMutation({
    mutationFn: (file: File) =>
      assetsApi
        .uploadCompanyLogo(selectedCompanyId!, file)
        .then((asset) => companiesApi.update(selectedCompanyId!, { logoAssetId: asset.assetId })),
    onSuccess: (company) => {
      syncLogoState(company.logoUrl);
      setLogoUploadError(null);
    }
  });

  const clearLogoMutation = useMutation({
    mutationFn: () => companiesApi.update(selectedCompanyId!, { logoAssetId: null }),
    onSuccess: (company) => {
      setLogoUploadError(null);
      syncLogoState(company.logoUrl);
    }
  });

  function handleLogoFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] ?? null;
    event.currentTarget.value = "";
    if (!file) return;
    setLogoUploadError(null);
    logoUploadMutation.mutate(file);
  }

  async function handleClearLogo() {
    const confirmed = await confirmAction({
      title: "Remove the logo?",
      confirmLabel: "Remove logo",
      tone: "destructive",
    });
    if (confirmed) clearLogoMutation.mutate();
  }

  const archiveMutation = useMutation({
    mutationFn: ({ companyId }: { companyId: string }) =>
      companiesApi.archive(companyId),
    onSuccess: async (_result, { companyId }) => {
      // Never stay on the archived company's settings: the only visible
      // change would be the archive button going inert. Leave for wherever
      // still makes sense (another active company, the Cloud portfolio, or
      // the companies list), with a toast naming what happened.
      const archived = companies.find((company) => company.id === companyId);
      const archivedName = archived?.name ?? "Organisation";
      const departure = resolveCompanyArchiveDeparture({
        archivedCompanyId: companyId,
        companies,
        cloudPortfolioUrl: cloudPortfolioManageUrl(cloud?.cloudBaseUrl),
      });
      if (departure.kind === "cloud_portfolio") {
        // The whole organization is on its way to being archived by the
        // control plane; a full navigation to the Cloud portfolio replaces
        // this document, so cache invalidation below would never run.
        navigateTopLevel(departure.url);
        return;
      }
      if (departure.kind === "company") {
        toastActions?.pushToast({
          title: `${archivedName} is archived`,
          body: `Switched to ${departure.company.name}.`,
          tone: "info",
          dedupeKey: `company-archive-departure:${companyId}`,
        });
        setSelectedCompanyId(departure.company.id);
        navigate(`/${departure.company.issuePrefix}/dashboard`, { replace: true });
      } else {
        toastActions?.pushToast({
          title: `${archivedName} is archived`,
          body: "You can unarchive it from this list.",
          tone: "info",
          dedupeKey: `company-archive-departure:${companyId}`,
        });
        navigate(`/${archived?.issuePrefix ?? ""}/companies`, { replace: true });
      }
      await queryClient.invalidateQueries({
        queryKey: queryKeys.companies.all
      });
      await queryClient.invalidateQueries({
        queryKey: queryKeys.companies.stats
      });
    }
  });

  useEffect(() => {
    setBreadcrumbs([
      { label: selectedCompany?.name ?? "Organisation", href: "/dashboard" },
      { label: "Settings" }
    ]);
  }, [setBreadcrumbs, selectedCompany?.name]);

  if (!selectedCompany) {
    return (
      <div className="text-sm text-muted-foreground">
        No organisation selected. Choose an organisation from the switcher above.
      </div>
    );
  }

  function handleSaveGeneral() {
    generalMutation.mutate({
      name: companyName.trim(),
      description: description.trim() || null
    });
  }

  return (
    <div className="max-w-6xl space-y-6">
      <div className="flex items-center gap-2">
        <SlidersHorizontal className="h-5 w-5 text-muted-foreground" />
        <h1 className="text-lg font-semibold">General</h1>
      </div>

      <Tabs value={activeTab} onValueChange={handleTabChange} className="flex flex-col gap-6">
        <PageTabBar
          items={tabs}
          value={activeTab}
          onValueChange={handleTabChange}
          align="start"
          ariaLabel="Settings section"
          mobileLabel="Section of this page"
        />

        <TabsContent value="general" className="space-y-8">
          {/* General */}
          <div className="gs-glass-card max-w-2xl space-y-4 rounded-xl border p-5" data-tour="settings-name">
            <div className="gs-prop-heading text-xs font-medium text-muted-foreground uppercase tracking-wide">
              Name and description
            </div>
            <div className="space-y-3">
              <Field label="Organisation name" hint="The name people see for your organisation.">
                <Input
                  className="h-auto px-2.5 py-1.5 text-sm"
                  type="text"
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                />
                {isCloudManaged && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    Renaming can change this company's task ID prefix. Existing task IDs are
                    renumbered and old task links stop resolving.
                  </p>
                )}
              </Field>
              <Field
                label="Description"
                hint="Optional description shown in the organisation profile."
              >
                <Input
                  className="h-auto px-2.5 py-1.5 text-sm"
                  type="text"
                  value={description}
                  placeholder="Optional organisation description"
                  onChange={(e) => setDescription(e.target.value)}
                />
              </Field>
            </div>
          </div>

          {/* Appearance */}
          <div className="gs-glass-card max-w-2xl space-y-4 rounded-xl border p-5">
            <div className="gs-prop-heading text-xs font-medium text-muted-foreground uppercase tracking-wide">
              Appearance
            </div>
            <div className="space-y-3">
              <div className="flex items-start gap-4">
                <div className="shrink-0">
                  <CompanyPatternIcon
                    companyName={companyName || selectedCompany.name}
                    logoUrl={logoUrl || null}
                    className="rounded-(--rad-14)"
                  />
                </div>
                <div className="flex-1 space-y-3">
                  <Field
                    label="Logo"
                    hint="PNG, JPEG, WEBP, GIF or SVG. A square image works best."
                  >
                    <div className="space-y-2">
                      {/* A real button, not the browser's bare "Choose File / No file chosen". */}
                      <div className="flex flex-wrap items-center gap-2">
                        <Button size="sm" variant="outline" asChild>
                          <label className="cursor-pointer focus-within:ring-2 focus-within:ring-ring">
                            {logoUploadMutation.isPending ? "Uploading..." : logoUrl ? "Change logo" : "Upload logo"}
                            <input
                              type="file"
                              accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
                              onChange={handleLogoFileChange}
                              className="sr-only"
                              data-testid="company-settings-logo-input"
                            />
                          </label>
                        </Button>
                      {logoUrl && (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={handleClearLogo}
                            disabled={clearLogoMutation.isPending}
                          >
                            {clearLogoMutation.isPending ? "Removing..." : "Remove logo"}
                          </Button>
                        </>
                      )}
                      </div>
                      {(logoUploadMutation.isError || logoUploadError) && (
                        <span className="text-xs text-destructive">
                          {logoUploadError ??
                            (logoUploadMutation.error instanceof Error
                              ? logoUploadMutation.error.message
                              : "Logo upload failed")}
                        </span>
                      )}
                      {clearLogoMutation.isError && (
                        <span className="text-xs text-destructive">
                          {clearLogoMutation.error.message}
                        </span>
                      )}
                      {logoUploadMutation.isPending && (
                        <span className="text-xs text-muted-foreground">Uploading logo...</span>
                      )}
                    </div>
                  </Field>
                </div>
              </div>
            </div>
          </div>

          {/* Save button for General + Appearance */}
          {generalDirty && (
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                onClick={handleSaveGeneral}
                disabled={generalMutation.isPending || !companyName.trim()}
              >
                {generalMutation.isPending ? "Saving..." : "Save changes"}
              </Button>
              {generalMutation.isError && (
                <span className="text-xs text-destructive">
                  {generalMutation.error instanceof Error
                      ? generalMutation.error.message
                      : "Your change was not saved. Try again."}
                </span>
              )}
            </div>
          )}

          {/* Hiring */}
          <div className="gs-glass-card max-w-2xl space-y-4 rounded-xl border p-5" data-testid="company-settings-team-section">
            <div className="gs-prop-heading text-xs font-medium text-muted-foreground uppercase tracking-wide">
              Hiring
            </div>
            <div>
              <ToggleField
                label="Ask me before a new agent joins"
                hint="A new agent waits in Decisions until someone who runs the organisation approves it."
                checked={!!selectedCompany.requireBoardApprovalForNewAgents}
                onChange={(v) => settingsMutation.mutate(v)}
                toggleTestId="company-settings-team-approval-toggle"
              />
            </div>
          </div>

          {/* Agent hours */}
          <div className="gs-glass-card max-w-2xl space-y-4 rounded-xl border p-5" data-testid="company-settings-hourly-rate-section">
            <div className="gs-prop-heading text-xs font-medium text-muted-foreground uppercase tracking-wide">
              Agent hours
            </div>
            <Field
              label="Hourly wage"
              hint="The dashboard values agent hours at this rate per hour, for example a local minimum wage or an agency rate. Leave empty to show hours only."
            >
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  className="h-auto w-40 px-2.5 py-1.5 text-sm"
                  type="text"
                  inputMode="decimal"
                  aria-label="Hourly wage"
                  value={hourlyRate}
                  placeholder="Not set"
                  onChange={(e) => setHourlyRate(e.target.value)}
                />
                {hourlyRateDirty && (
                  <Button
                    size="sm"
                    onClick={() => {
                      if (parsedHourlyRate !== "invalid") hourlyRateMutation.mutate(parsedHourlyRate);
                    }}
                    disabled={hourlyRateMutation.isPending || parsedHourlyRate === "invalid"}
                  >
                    {hourlyRateMutation.isPending ? "Saving..." : "Save rate"}
                  </Button>
                )}
              </div>
              {parsedHourlyRate === "invalid" && (
                <p className="mt-1 text-xs text-destructive">Enter an amount like 12.50, or leave it empty.</p>
              )}
              {hourlyRateMutation.isError && (
                <p className="mt-1 text-xs text-destructive">
                  {hourlyRateMutation.error instanceof Error ? hourlyRateMutation.error.message : "Your change was not saved. Try again."}
                </p>
              )}
            </Field>
          </div>

          <InstanceGeneralSettings embedded sections={["aiAccessRoute", "signOut"]} />

          <CompanyPauseSection company={selectedCompany} />

          {/* Danger Zone */}
          <div className="space-y-4">
            <div className="text-xs font-medium text-destructive uppercase tracking-wide">
              Archive
            </div>
            <div className="space-y-3 rounded-xl border border-destructive/25 bg-destructive/5 px-4 py-4">
              <p className="text-sm text-muted-foreground">
                Archive this organisation to hide it from the sidebar. Nothing is deleted.
              </p>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={
                    archiveMutation.isPending ||
                    selectedCompany.status === "archived"
                  }
                  onClick={async () => {
                    if (!selectedCompanyId) return;
                    const confirmed = await confirmAction({
                      title: `Archive "${selectedCompany.name}"?`,
                      description: "The organisation will be hidden from the sidebar. Nothing is deleted.",
                      confirmLabel: "Archive",
                      tone: "destructive",
                    });
                    if (!confirmed) return;
                    archiveMutation.mutate({ companyId: selectedCompanyId });
                  }}
                >
                  {archiveMutation.isPending
                    ? "Archiving..."
                    : selectedCompany.status === "archived"
                    ? "Already archived"
                    : "Archive organisation"}
                </Button>
                {archiveMutation.isError && (
                  <span className="text-xs text-destructive">
                    {archiveMutation.error instanceof Error
                      ? archiveMutation.error.message
                      : "Could not archive this organisation. Please try again."}
                  </span>
                )}
              </div>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="agents" className="space-y-8">
          <InstanceGeneralSettings embedded sections={["runAdmission", "teamCatalogFilter", "teamCatalogAddMode"]} />
          <InteractionGovernancePanel
            governance={governance}
            onChange={handleGovernanceChange}
            isPending={governanceMutation.isPending}
            errorMessage={
              governanceMutation.isError
                ? governanceMutation.error instanceof Error
                  ? governanceMutation.error.message
                  : "Failed to save interaction governance"
                : null
            }
          />
        </TabsContent>

        <TabsContent value="security" className="space-y-8">
          <InstanceGeneralSettings embedded sections={SECURITY_SECTIONS} />
          <SignInActivitySection />
        </TabsContent>

        <TabsContent value="backups" className="space-y-8">
          <InstanceGeneralSettings embedded sections={BACKUP_SECTIONS} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

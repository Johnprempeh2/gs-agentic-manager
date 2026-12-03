import { useQuery } from "@tanstack/react-query";
import { useLocation, useNavigate } from "@/lib/router";
import { Tabs } from "@/components/ui/tabs";
import { instanceSettingsApi } from "../api/instanceSettings";
import { queryKeys } from "../lib/queryKeys";
import { PageTabBar } from "./PageTabBar";

/**
 * Pages that answer one question share one place (Dec 2026 review): the
 * sidebar already folds them into a group, and these tabs join the pages
 * themselves, so Deliverables, Prototypes, Links and Files read as one hub
 * rather than four places. Shown only on the hub's own list pages.
 */
export interface HubTab {
  value: string;
  label: string;
  /** The page the tab opens; the tab is lit on this path. */
  to: string;
  /** Other list paths that belong to this tab. */
  also?: RegExp;
}

export interface Hub {
  id: string;
  label: string;
  tabs: HubTab[];
  /** Hub shown only when this is true (a feature switch). */
  needs?: "pipelines";
}

export const HUBS: Hub[] = [
  {
    id: "work-produced",
    label: "Work produced",
    tabs: [
      { value: "deliverables", label: "Documents", to: "/deliverables" },
      { value: "prototypes", label: "Prototypes", to: "/prototypes" },
      { value: "links", label: "Links", to: "/links" },
      { value: "artifacts", label: "Files", to: "/artifacts" },
    ],
  },
  {
    id: "clients",
    label: "Clients",
    needs: "pipelines",
    tabs: [
      { value: "pipelines", label: "Pipeline", to: "/pipelines" },
      { value: "organisations", label: "Organisations", to: "/organisations" },
    ],
  },
  {
    id: "team",
    label: "Team",
    tabs: [
      { value: "agents", label: "Agents", to: "/agents/all", also: /^\/agents\/(active|paused|error|builtin)$/ },
      { value: "weekly-report", label: "This week", to: "/weekly-report" },
      { value: "scorecard", label: "Scorecard", to: "/scorecard" },
      { value: "conference-room", label: "Conference Room", to: "/board-chat" },
    ],
  },
];

/** The hub and tab for a board path without its company prefix, or null. */
export function hubForPath(path: string): { hub: Hub; tab: HubTab } | null {
  const clean = path.replace(/\/+$/, "") || "/";
  for (const hub of HUBS) {
    const tab = hub.tabs.find((candidate) => candidate.to === clean || candidate.also?.test(clean));
    if (tab) return { hub, tab };
  }
  return null;
}

export function HubTabs() {
  const location = useLocation();
  const navigate = useNavigate();
  // Board routes carry the company prefix ("/GRE/links"); hubs are written without it.
  const path = location.pathname.replace(/^\/[^/]+/, "");
  const match = hubForPath(path);
  const { data: experimentalSettings } = useQuery({
    queryKey: queryKeys.instance.experimentalSettings,
    queryFn: () => instanceSettingsApi.getExperimental(),
    enabled: match?.hub.needs === "pipelines",
  });
  if (!match) return null;
  if (match.hub.needs === "pipelines" && experimentalSettings?.enablePipelines !== true) return null;
  const { hub, tab } = match;
  return (
    <div className="mb-4 print:hidden" data-hub={hub.id}>
      <Tabs
        value={tab.value}
        onValueChange={(value) => {
          const next = hub.tabs.find((candidate) => candidate.value === value);
          if (next) navigate(next.to);
        }}
      >
        <PageTabBar
          items={hub.tabs.map(({ value, label }) => ({ value, label }))}
          value={tab.value}
          onValueChange={(value) => {
            const next = hub.tabs.find((candidate) => candidate.value === value);
            if (next) navigate(next.to);
          }}
          align="start"
          ariaLabel={hub.label}
          mobileLabel={hub.label}
        />
      </Tabs>
    </div>
  );
}

// Edition values for one-client-per-instance deployments (GRE-86 / GRE-87).
//
// An edition is only the pair of env values an instance starts with:
// `GSAM_MANAGED_CONFIG` (features pinned on/off, never stored in the DB) and
// `GSAM_HIDDEN_SETTINGS` (settings hidden in the UI; floored routes get 403).
// The lists below are section 5 of the product brief on GRE-83. Change them
// only when that section changes.

import {
  INSTANCE_FEATURE_CATALOG,
  INSTANCE_FEATURE_KEYS,
  featureDependencyViolations,
  type InstanceFeatureKey,
} from "../../packages/shared/src/feature-catalog.js";
import { parseHiddenSettingsList } from "../../packages/shared/src/settings-visibility.js";
import {
  GREATSTONE_ONLY_FEATURE_KEYS,
  SIGNED_KEY_ONLY_FEATURE_KEYS,
} from "../../packages/shared/src/client-install.js";

export const EDITIONS = ["managed", "managed-plus"] as const;
export type Edition = (typeof EDITIONS)[number];

/** Section 5, Managed, "Features on". */
export const MANAGED_FEATURES_ON = [
  "enableStreamlinedUi",
  "enableStreamlinedLeftNavigation",
  "enableIsolatedWorkspaces",
  "enableIsolatedWorkspacesByDefault",
] as const satisfies readonly InstanceFeatureKey[];

/**
 * Section 5, Managed, "Features off": the named beta features, plus
 * enableManagedSandboxOnly (off since revision 5, GRE-160: with it on and no
 * sandbox provider, every agent run is refused).
 */
export const MANAGED_FEATURES_OFF = [
  "enableManagedSandboxOnly",
  "enablePipelines",
  "enableCases",
  // GRE-7699 graduated Deep Dive for Greatstone and self-hosted; client
  // editions keep the gate (same rule as GRE-1633), Managed plus can pass it on.
  "enableDeepDive",
  // Intelligence page (Daily Pulse and AI hub): Greatstone internal for now.
  // GRE-7703 graduated it for Greatstone and self-hosted; client installs keep
  // it off (GREATSTONE_ONLY_FEATURE_KEYS).
  "enableIntelligence",
  // GRE-1621 graduated these for Greatstone and self-hosted; client editions
  // keep the gate (Everest on GRE-1632). Packaging v2 (GRE-1086): "Needs
  // configuration", so Managed plus or an entitlement turns each one on.
  "enableAgentChat",
  "enableBuiltInAgents",
  "enableIssuePlanDecompositions",
  // GRE-1622 graduated these; same client rule (GRE-1633).
  "enableSummaries",
  "enableStatusCards",
  // GRE-7704 graduated Team Chat; same client rule (GRE-1633).
  "enableTeamChat",
  "enableChatConnectors",
  "enableMemoryConnectors",
  "enableExternalObjects",
  "enableSmokeLab",
  "enableWorktreeRunExecution",
  "enableSandboxDuplexBridge",
  "enableEnvironments",
  "enableOwnerInstanceAdmin",
  // GRE-1382: Strategy module (KPI cascade and readings). Off in Managed; it is
  // sold apart from basic goals (D2 rule 2 on GRE-1354).
  "enableStrategy",
  // GRE-1135: board control panel. Off in Managed; the strategy edition passes
  // it on Managed plus (Harbor's edition doc on GRE-1136, section 5). Needs
  // enableStrategy (D2 rule 1 on GRE-1354). GRE-7701 graduated it for
  // Greatstone and self-hosted; client editions keep the gate (GRE-1633).
  "enableStrategyBoard",
  // GRE-1743: paid model checks on tool results. Off in client installs until
  // Beacon's beta scorecard passes it; the operator owns the spend decision.
  "enablePromptInjectionModelChecks",
] as const satisfies readonly InstanceFeatureKey[];

/**
 * Not an edition value (GRE-2346): the Website screens (Site Studio) are on in
 * a client install only while a valid signed entitlement document grants
 * them, in both editions. The edition does not pin them; the app ignores a
 * pinned value. Each key here needs a reason.
 */
export const SIGNED_KEY_ONLY = {
  enableWebsiteView: "Site Studio: on only with the signed `enableWebsiteView` key (GRE-2346).",
} as const satisfies Record<(typeof SIGNED_KEY_ONLY_FEATURE_KEYS)[number], string>;

/**
 * Section 5, "Default is OK" (GRE-575): switches a client install leaves at the
 * app default, with the reason. Every catalog switch must be in exactly one of
 * MANAGED_FEATURES_ON, MANAGED_FEATURES_OFF, SIGNED_KEY_ONLY or this list; editions.test.ts
 * fails and names any switch that has no decision.
 */
export const CLIENT_DEFAULT_OK = {
  enableApps: "Compatibility key; Apps is always on and the app ignores the value.",
  enableNativeRunner:
    "Compatibility key; Runner graduated (GRE-1436), is always on and the app ignores the value (Everest on GRE-2398).",
  enableConferenceRoomChat:
    "Compatibility key; Conference Room Chat graduated (GRE-1624), is always on and the app ignores the value (Everest on GRE-2398).",
  enableMcpAggregators: "Compatibility key; MCP aggregators are always on and the app ignores the value.",
  enableRunnerPreviewIngress: "Deprecated compatibility key; runner ingress follows the Runner setting.",
  enableDecisions: "Compatibility key; Decisions graduated (GRE-66), is always shown and the app ignores the value.",
  enableClassicTaskInterface: "Off by default; clients use the chat task page.",
  enableGoalsSidebarLink: "Compatibility key; Goals graduated (GRE-191), is always in the sidebar and the app ignores the value.",
  enableWorkspaceBranchReconcileForward:
    "Compatibility key; branch reconcile forward graduated (GRE-1438), is always on and the app ignores the value.",
  enableWorkspaceDirtyQuarantineRepair:
    "Compatibility key; dirty quarantine repair graduated (GRE-1439), is always on and the app ignores the value.",
  enableExperimentalFileViewer:
    "Compatibility key; the file viewer graduated (GRE-1623), is always on and the app ignores the value.",
  enableFirstTaskPlanProposal: "Off by default; experimental and its settings are hidden.",
  enableSimplifiedEnglishInteractions:
    "Off in client installs (Cloud default, GRE-1633); a Greatstone house style, not a client setting.",
  enableBetaSkills: "Off in client installs (Cloud default, GRE-1633); clients run released skills only.",
  enablePaperclipDeveloperMode: "Off by default; maintainer tools only.",
  enableServerInfoDebugView:
    "Compatibility key; the Server Info view graduated (GRE-1623), is always on and the app ignores the value.",
  autoRestartDevServerWhenIdle: "Off by default; local development only.",
} as const satisfies Partial<Record<InstanceFeatureKey, string>>;

/** Section 5, Managed, "Hidden settings". Managed plus keeps the same list. */
export const MANAGED_HIDDEN_SETTINGS = [
  "instance.experimental",
  "instance.experimental.*",
  "instance.adapters",
  "instance.plugins",
  // GRE-124 section 5 (John, 28 Sep): a client install has no Releases page.
  "instance.releases",
  "instance.access",
  "instance.environments",
  "company.secrets",
  "company.import",
  "company.export",
  "company.invites",
  "instance.general.backupRetention",
  "instance.general.feedbackDataSharingPreference",
] as const;

export interface EditionValues {
  edition: Edition;
  /** Value for GSAM_MANAGED_CONFIG. */
  managedConfig: string;
  /** Value for GSAM_HIDDEN_SETTINGS. */
  hiddenSettings: string;
  /** Every feature the running instance must report as on. */
  expectOn: InstanceFeatureKey[];
  /** Every feature the running instance must report as off. */
  expectOff: InstanceFeatureKey[];
}

export interface EditionInput {
  edition: Edition;
  /**
   * Managed plus only: beta features whose Beacon verdict (GRE-81) has passed.
   * The caller must take this list from the verdicts; nothing is on by default.
   */
  passedBetaFeatures?: readonly string[];
  catalogVersion: string;
}

function tierOf(key: InstanceFeatureKey) {
  return INSTANCE_FEATURE_CATALOG[key].tier;
}

function isFeatureKey(key: string): key is InstanceFeatureKey {
  return Object.prototype.hasOwnProperty.call(INSTANCE_FEATURE_CATALOG, key);
}

/**
 * Build the env values for an edition. Throws when the input or this build's
 * feature catalog does not match section 5, so a wrong edition never starts.
 */
export function buildEditionValues(input: EditionInput): EditionValues {
  if (!EDITIONS.includes(input.edition)) {
    throw new Error(`Unknown edition "${input.edition}" (allowed: ${EDITIONS.join(", ")})`);
  }
  if (input.catalogVersion.trim().length === 0) {
    throw new Error("catalogVersion must not be blank");
  }

  for (const key of [...MANAGED_FEATURES_ON, ...MANAGED_FEATURES_OFF]) {
    if (!isFeatureKey(key)) {
      throw new Error(`Feature "${key}" from section 5 is not in this build's feature catalog`);
    }
  }

  const passed = [...new Set((input.passedBetaFeatures ?? []).map((key) => key.trim()).filter(Boolean))];
  if (input.edition === "managed" && passed.length > 0) {
    throw new Error("The Managed edition takes no passed beta features; use managed-plus");
  }
  const offList: readonly string[] = MANAGED_FEATURES_OFF;
  for (const key of passed) {
    if (!offList.includes(key)) {
      throw new Error(
        `"${key}" is not a Managed "off" beta feature in section 5; only those can be turned on for Managed plus`,
      );
    }
    if (key === "enableOwnerInstanceAdmin") {
      throw new Error(`"${key}" gives instance admin powers and is never part of Managed plus`);
    }
    if ((GREATSTONE_ONLY_FEATURE_KEYS as readonly string[]).includes(key)) {
      throw new Error(`"${key}" is Greatstone-only and is never part of a client install`);
    }
    if (key === "enableManagedSandboxOnly") {
      throw new Error(`"${key}" needs a sandbox provider and is off in both editions (GRE-160)`);
    }
  }

  const on = new Set<InstanceFeatureKey>([...MANAGED_FEATURES_ON, ...(passed as InstanceFeatureKey[])]);
  // GRE-1382: the app would read the dependent switch as off, so refuse it here.
  for (const { feature, requires } of featureDependencyViolations(Object.fromEntries([...on].map((key) => [key, true])))) {
    throw new Error(`"${feature}" needs "${requires}"; pass both or neither`);
  }

  // GSAM_MANAGED_CONFIG accepts only tier "managed" keys. Pin exactly the
  // section 5 keys; CLIENT_DEFAULT_OK keys keep the app default.
  const features: Record<string, boolean> = {};
  for (const key of INSTANCE_FEATURE_KEYS) {
    if (tierOf(key) !== "managed") continue;
    if (on.has(key)) features[key] = true;
    else if (offList.includes(key)) features[key] = false;
  }
  for (const key of MANAGED_FEATURES_OFF) {
    if (tierOf(key) !== "managed") {
      throw new Error(`"${key}" has tier "${tierOf(key)}" in this build; the edition cannot pin it off`);
    }
  }

  // A "preference" key cannot be pinned by GSAM_MANAGED_CONFIG. The Managed
  // "on" preference keys (the streamlined UI pair) must default to on in this
  // build; hiding instance.experimental.* then keeps them from being changed.
  for (const key of on) {
    if (tierOf(key) === "managed") continue;
    if (INSTANCE_FEATURE_CATALOG[key].selfHostedDefault !== true) {
      throw new Error(
        `"${key}" has tier "${tierOf(key)}" and does not default to on in this build; the edition cannot pin it`,
      );
    }
  }

  const managedConfig = JSON.stringify({
    v: 1,
    mode: "cloud",
    catalogVersion: input.catalogVersion,
    features,
    plugins: { autoInstall: [] },
  });

  const hiddenSettings = MANAGED_HIDDEN_SETTINGS.join(",");
  const parsedHidden = parseHiddenSettingsList(hiddenSettings);
  if (parsedHidden.unknown.length > 0) {
    throw new Error(`Hidden settings not known to this build: ${parsedHidden.unknown.join(", ")}`);
  }

  const expectOn = [...on].sort();
  const expectOff = MANAGED_FEATURES_OFF.filter((key) => !on.has(key)).sort();

  return { edition: input.edition, managedConfig, hiddenSettings, expectOn, expectOff };
}

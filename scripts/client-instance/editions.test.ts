// Run: node cli/node_modules/tsx/dist/cli.mjs --test scripts/client-instance/editions.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  GRADUATED_INSTANCE_FEATURE_KEYS,
  INSTANCE_FEATURE_CATALOG,
  INSTANCE_FEATURE_KEYS,
} from "../../packages/shared/src/feature-catalog.js";
import {
  applyCloudCatalogDefaults,
  applyManagedExperimentalOverlay,
  normalizeExperimentalSettings,
} from "../../server/src/services/instance-settings.js";
import { parseManagedConfigEnv } from "../../server/src/services/managed-config.js";
import {
  CLIENT_DEFAULT_OK,
  MANAGED_FEATURES_OFF,
  MANAGED_FEATURES_ON,
  MANAGED_HIDDEN_SETTINGS,
  SIGNED_KEY_ONLY,
  buildEditionValues,
} from "./editions.js";

const catalogVersion = "test";

test("Managed values are accepted by the app's own GSAM_MANAGED_CONFIG parser", () => {
  const values = buildEditionValues({ edition: "managed", catalogVersion });
  const parsed = parseManagedConfigEnv({ GSAM_MANAGED_CONFIG: values.managedConfig });
  assert.ok(parsed);
  for (const key of MANAGED_FEATURES_ON) {
    if (INSTANCE_FEATURE_CATALOG[key].tier === "managed") assert.equal(parsed.features[key as never], true, key);
  }
  for (const key of MANAGED_FEATURES_OFF) {
    assert.equal(parsed.features[key as never], false, key);
  }
  assert.deepEqual(parsed.plugins.autoInstall, []);
});

test("Managed pins exactly the section 5 features", () => {
  const values = buildEditionValues({ edition: "managed", catalogVersion });
  const parsed = parseManagedConfigEnv({ GSAM_MANAGED_CONFIG: values.managedConfig });
  assert.ok(parsed);
  const managedOn = MANAGED_FEATURES_ON.filter((key) => INSTANCE_FEATURE_CATALOG[key].tier === "managed");
  assert.deepEqual(Object.keys(parsed.features).sort(), [...managedOn, ...MANAGED_FEATURES_OFF].sort());
  assert.deepEqual(values.expectOff, [...MANAGED_FEATURES_OFF].sort());
  assert.deepEqual(values.expectOn, [...MANAGED_FEATURES_ON].sort());
});

test("every feature switch has one client-install decision (GRE-575)", () => {
  const decisions = new Map<string, string[]>();
  const add = (key: string, list: string) => decisions.set(key, [...(decisions.get(key) ?? []), list]);
  for (const key of MANAGED_FEATURES_ON) add(key, "Managed on");
  for (const key of MANAGED_FEATURES_OFF) add(key, "Managed off");
  for (const key of Object.keys(SIGNED_KEY_ONLY)) add(key, "signed key only");
  for (const key of Object.keys(CLIENT_DEFAULT_OK)) add(key, "default is OK");

  const missing = INSTANCE_FEATURE_KEYS.filter((key) => !decisions.has(key));
  assert.deepEqual(missing, [], `No client-install decision for: ${missing.join(", ")}`);
  const twice = [...decisions].filter(([, lists]) => lists.length > 1).map(([key, lists]) => `${key} (${lists.join(", ")})`);
  assert.deepEqual(twice, [], `More than one decision for: ${twice.join(", ")}`);
  const unknown = [...decisions.keys()].filter((key) => !Object.hasOwn(INSTANCE_FEATURE_CATALOG, key));
  assert.deepEqual(unknown, [], `Not in the feature catalog: ${unknown.join(", ")}`);
  for (const [key, reason] of Object.entries(CLIENT_DEFAULT_OK)) {
    assert.ok(reason.trim().length > 0, `"default is OK" needs a reason: ${key}`);
  }
});

test("a graduated key's client note never says it is off (row 318)", () => {
  // enableBetaSkills and enableSimplifiedEnglishInteractions are graduated
  // (stored values are ignored) but a real, named GRE-1633 house-style split
  // still keeps them off in client installs: that is a true "Off" note, not
  // the enableDecisions bug this check guards against (GRE-7451), where the
  // note claimed an edition-specific "off" that no code actually read.
  for (const { key } of GRADUATED_INSTANCE_FEATURE_KEYS) {
    const note = CLIENT_DEFAULT_OK[key as keyof typeof CLIENT_DEFAULT_OK];
    if (note === undefined || /GRE-1633/.test(note)) continue;
    assert.match(
      note,
      /^(Compatibility key|Deprecated compatibility key)/,
      `${key} graduated; its CLIENT_DEFAULT_OK note must start "Compatibility key" or "Deprecated compatibility key", not: ${note}`,
    );
  }
});

test("\"default is OK\" switches are not pinned", () => {
  const values = buildEditionValues({ edition: "managed", catalogVersion });
  const parsed = parseManagedConfigEnv({ GSAM_MANAGED_CONFIG: values.managedConfig });
  assert.ok(parsed);
  for (const key of Object.keys(CLIENT_DEFAULT_OK)) {
    assert.equal(Object.hasOwn(parsed.features, key), false, key);
  }
});

test("\"default is OK\" switches marked off stay off in a client install (GRE-847, row 116)", () => {
  const values = buildEditionValues({ edition: "managed", catalogVersion });
  const parsed = parseManagedConfigEnv({ GSAM_MANAGED_CONFIG: values.managedConfig });
  assert.ok(parsed);
  // What a fresh client install reads when nothing is stored: schema default,
  // then the Cloud catalog default rule, then the managed overlay.
  const { experimental } = applyManagedExperimentalOverlay(
    applyCloudCatalogDefaults(normalizeExperimentalSettings({}), {}, parsed),
    parsed,
  );
  const effective = experimental as unknown as Record<string, unknown>;
  for (const [key, reason] of Object.entries(CLIENT_DEFAULT_OK)) {
    if (!/^Off\b/.test(reason)) {
      assert.match(reason, /compatibility key/i, `${key}: reason must start "Off" or name a compatibility key`);
      continue;
    }
    assert.equal(
      INSTANCE_FEATURE_CATALOG[key as keyof typeof INSTANCE_FEATURE_CATALOG].cloudDefault,
      false,
      `${key} is "default is OK" because it is off, but its catalog cloudDefault is not false: pin it in MANAGED_FEATURES_OFF, or ask Harbor for a brief change`,
    );
    assert.equal(
      effective[key],
      false,
      `${key} is "default is OK" because it is off, but a client install reads it as on: pin it in MANAGED_FEATURES_OFF, or ask Harbor for a brief change`,
    );
  }
});

test("client installs never show Deep Dive (deep dive design, section 5 rule 12)", () => {
  for (const edition of ["managed", "managed-plus"] as const) {
    const values = buildEditionValues({ edition, catalogVersion });
    const parsed = parseManagedConfigEnv({ GSAM_MANAGED_CONFIG: values.managedConfig });
    assert.ok(parsed);
    assert.equal(parsed.features.enableDeepDive, false, edition);
    assert.ok(values.expectOff.includes("enableDeepDive"), edition);
  }
});

test("signed-key-only switches are not pinned by either edition (GRE-2346)", () => {
  for (const edition of ["managed", "managed-plus"] as const) {
    const parsed = parseManagedConfigEnv({ GSAM_MANAGED_CONFIG: buildEditionValues({ edition, catalogVersion }).managedConfig });
    assert.ok(parsed);
    for (const key of Object.keys(SIGNED_KEY_ONLY)) assert.equal(Object.hasOwn(parsed.features, key), false, `${edition}: ${key}`);
  }
});

test("editions leave Runner and Conference Room Chat at the always-on default (GRE-2398)", () => {
  const keys = ["enableNativeRunner", "enableConferenceRoomChat"] as const;
  for (const edition of ["managed", "managed-plus"] as const) {
    const values = buildEditionValues({ edition, catalogVersion });
    const parsed = parseManagedConfigEnv({ GSAM_MANAGED_CONFIG: values.managedConfig });
    assert.ok(parsed);
    const { experimental } = applyManagedExperimentalOverlay(
      applyCloudCatalogDefaults(normalizeExperimentalSettings({}), {}, parsed),
      parsed,
    );
    for (const key of keys) {
      // Verify fails on a new instance when the edition expects off what the app reads on.
      assert.equal(Object.hasOwn(parsed.features, key), false, `${edition}: ${key} is pinned`);
      assert.ok(!values.expectOff.includes(key), `${edition}: ${key} is expected off`);
      assert.equal(experimental[key], true, `${edition}: ${key}`);
    }
  }
});

test("client installs keep Chat and Memory connectors off; Greatstone and self-hosted read them on (GRE-1620, GRE-1633)", () => {
  const keys = ["enableChatConnectors", "enableMemoryConnectors"] as const;
  for (const edition of ["managed", "managed-plus"] as const) {
    const values = buildEditionValues({ edition, catalogVersion });
    const parsed = parseManagedConfigEnv({ GSAM_MANAGED_CONFIG: values.managedConfig });
    assert.ok(parsed);
    const { experimental } = applyManagedExperimentalOverlay(
      applyCloudCatalogDefaults(normalizeExperimentalSettings({}), {}, parsed),
      parsed,
    );
    for (const key of keys) {
      assert.equal(parsed.features[key], false, `${edition}: ${key}`);
      assert.ok(values.expectOff.includes(key), `${edition}: ${key}`);
      assert.equal(experimental[key], false, `${edition}: ${key}`);
    }
  }
  const selfHosted = normalizeExperimentalSettings({ enableChatConnectors: false, enableMemoryConnectors: false });
  for (const key of keys) assert.equal(selfHosted[key], true, key);
});

test("client installs keep the GRE-1621 and GRE-1622 gates; Greatstone and self-hosted read them on (GRE-1633)", () => {
  const pinned = [
    "enableAgentChat",
    "enableBuiltInAgents",
    "enableIssuePlanDecompositions",
    "enableSummaries",
    "enableStatusCards",
  ] as const;
  const cloudOff = ["enableBetaSkills", "enableSimplifiedEnglishInteractions"] as const;
  // An old stored row says on for every key; a client install still reads them off.
  const stored = Object.fromEntries([...pinned, ...cloudOff].map((key) => [key, true]));
  for (const edition of ["managed", "managed-plus"] as const) {
    const values = buildEditionValues({ edition, catalogVersion });
    const parsed = parseManagedConfigEnv({ GSAM_MANAGED_CONFIG: values.managedConfig });
    assert.ok(parsed);
    const { experimental } = applyManagedExperimentalOverlay(
      applyCloudCatalogDefaults(normalizeExperimentalSettings(stored), stored, parsed),
      parsed,
    );
    for (const key of pinned) {
      assert.equal(parsed.features[key], false, `${edition}: ${key}`);
      assert.ok(values.expectOff.includes(key), `${edition}: ${key}`);
      assert.equal(experimental[key], false, `${edition}: ${key}`);
    }
    for (const key of cloudOff) {
      assert.equal(experimental[key], false, `${edition}: ${key}`);
      assert.equal(key in parsed.features, false, `${edition}: ${key} is a preference key, never in the managed config`);
    }
  }
  // Packaging v2 "Needs configuration": Managed plus can turn each pinned one on.
  const plus = buildEditionValues({ edition: "managed-plus", passedBetaFeatures: [...pinned], catalogVersion });
  const plusParsed = parseManagedConfigEnv({ GSAM_MANAGED_CONFIG: plus.managedConfig });
  assert.ok(plusParsed);
  for (const key of pinned) {
    assert.equal(plusParsed.features[key], true, key);
    assert.ok(plus.expectOn.includes(key), key);
  }
  // Greatstone and self-hosted: no managed config, and a stored off is ignored.
  const offRow = Object.fromEntries([...pinned, ...cloudOff].map((key) => [key, false]));
  const selfHosted = applyCloudCatalogDefaults(normalizeExperimentalSettings(offRow), offRow, null);
  for (const key of [...pinned, ...cloudOff]) assert.equal(selfHosted[key], true, key);
});

test("agents can run without a sandbox provider (GRE-160)", () => {
  for (const edition of ["managed", "managed-plus"] as const) {
    const values = buildEditionValues({ edition, catalogVersion });
    const parsed = parseManagedConfigEnv({ GSAM_MANAGED_CONFIG: values.managedConfig });
    assert.ok(parsed);
    assert.equal(parsed.features.enableManagedSandboxOnly, false, edition);
    assert.equal(parsed.features.enableIsolatedWorkspaces, true, edition);
    assert.ok(values.expectOff.includes("enableManagedSandboxOnly"));
  }
});

test("hidden settings are exactly section 5", () => {
  const values = buildEditionValues({ edition: "managed", catalogVersion });
  assert.equal(values.hiddenSettings, MANAGED_HIDDEN_SETTINGS.join(","));
  assert.equal(
    buildEditionValues({ edition: "managed-plus", passedBetaFeatures: ["enableTeamChat"], catalogVersion }).hiddenSettings,
    values.hiddenSettings,
  );
});

test("both editions hide Releases (GRE-129)", () => {
  for (const values of [
    buildEditionValues({ edition: "managed", catalogVersion }),
    buildEditionValues({ edition: "managed-plus", passedBetaFeatures: ["enableTeamChat"], catalogVersion }),
  ]) {
    assert.ok(values.hiddenSettings.split(",").includes("instance.releases"));
  }
});

test("the same input gives the same values", () => {
  const a = buildEditionValues({ edition: "managed-plus", passedBetaFeatures: ["enableTeamChat", "enablePipelines"], catalogVersion });
  const b = buildEditionValues({ edition: "managed-plus", passedBetaFeatures: ["enablePipelines", "enableTeamChat"], catalogVersion });
  assert.deepEqual(a, b);
});

test("Managed plus turns on only the passed features", () => {
  const values = buildEditionValues({ edition: "managed-plus", passedBetaFeatures: ["enablePipelines"], catalogVersion });
  const parsed = parseManagedConfigEnv({ GSAM_MANAGED_CONFIG: values.managedConfig });
  assert.ok(parsed);
  assert.equal(parsed.features.enablePipelines, true);
  assert.equal(parsed.features.enableTeamChat, false);
  assert.ok(values.expectOn.includes("enablePipelines"));
  assert.ok(!values.expectOff.includes("enablePipelines"));
});

test("Managed plus with no passed features equals Managed features", () => {
  const managed = buildEditionValues({ edition: "managed", catalogVersion });
  const plus = buildEditionValues({ edition: "managed-plus", passedBetaFeatures: [], catalogVersion });
  assert.equal(plus.managedConfig, managed.managedConfig);
});

test("rejects features without a place in section 5", () => {
  assert.throws(() => buildEditionValues({ edition: "managed", passedBetaFeatures: ["enableTeamChat"], catalogVersion }), /Managed edition/);
  assert.throws(
    () => buildEditionValues({ edition: "managed-plus", passedBetaFeatures: ["enableApps"], catalogVersion }),
    /not a Managed "off" beta feature/,
  );
  assert.throws(
    () => buildEditionValues({ edition: "managed-plus", passedBetaFeatures: ["notAFeature"], catalogVersion }),
    /not a Managed "off" beta feature/,
  );
  assert.throws(
    () => buildEditionValues({ edition: "managed-plus", passedBetaFeatures: ["enableOwnerInstanceAdmin"], catalogVersion }),
    /never part of Managed plus/,
  );
  assert.throws(
    () => buildEditionValues({ edition: "managed-plus", passedBetaFeatures: ["enableManagedSandboxOnly"], catalogVersion }),
    /off in both editions/,
  );
  assert.throws(
    () => buildEditionValues({ edition: "managed-plus", passedBetaFeatures: ["enableDeepDive"], catalogVersion }),
    /never part of a client install/,
  );
  assert.throws(
    () => buildEditionValues({ edition: "managed-plus", passedBetaFeatures: ["enableIntelligence"], catalogVersion }),
    /never part of a client install/,
  );
  // GRE-2346: the Website screens come from the signed key, never from an edition value.
  assert.throws(
    () => buildEditionValues({ edition: "managed-plus", passedBetaFeatures: ["enableWebsiteView"], catalogVersion }),
    /not a Managed "off" beta feature/,
  );
  assert.throws(() => buildEditionValues({ edition: "self-run" as never, catalogVersion }), /Unknown edition/);
});

test("Board needs Strategy on Managed plus (GRE-1382, D2 rule 1)", () => {
  assert.throws(
    () => buildEditionValues({ edition: "managed-plus", passedBetaFeatures: ["enableStrategyBoard"], catalogVersion }),
    /needs "enableStrategy"/,
  );
  const values = buildEditionValues({
    edition: "managed-plus",
    passedBetaFeatures: ["enableStrategy", "enableStrategyBoard"],
    catalogVersion,
  });
  assert.ok(values.expectOn.includes("enableStrategy"));
  assert.ok(values.expectOn.includes("enableStrategyBoard"));
  assert.ok(buildEditionValues({ edition: "managed", catalogVersion }).expectOff.includes("enableStrategy"));
});

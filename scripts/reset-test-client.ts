// GRE-2646: mirror the Greatstone Test Client into one company, or reset it
// after QA. Touches only the organisation linked to the website test customer:
// its pipeline cases and contacts are cleared and the six website people are
// linked again by website user id. No login, email or password is copied.
// Dry run by default; pass --apply to write. Refuses the live data folder
// (~/GSAM) unless --allow-live is given, which is for John's release only.
// With --site, the website bridge must mark the customer is_test_client: true
// first (fail closed). The website reset can call this as its GSAM step.
//   pnpm test-client:reset --company <id> [--site <websiteSiteId>] [--apply] [--allow-live]
import { homedir } from "node:os";
import { join } from "node:path";
import { createDb, resolveEmbeddedPostgresConnectionString } from "../packages/db/src/index.js";
import { loadConfig } from "../server/src/config.js";
import { websiteDataBridgeService } from "../server/src/services/website/data-bridge.js";
import { websiteModuleService } from "../server/src/services/website/module.js";
import { GREATSTONE_TEST_CLIENT, resetTestClient, type WebsiteTestCustomer } from "../server/src/services/test-client.js";

function parseFlag(name: string): string | null {
  const index = process.argv.indexOf(name);
  if (index < 0) return null;
  const value = process.argv[index + 1];
  return value && !value.startsWith("--") ? value : null;
}

async function main() {
  const companyId = parseFlag("--company");
  if (!companyId) throw new Error("Pass --company <id>: the reset touches one company only.");
  const config = loadConfig();
  const liveDir = join(homedir(), "GSAM");
  const pointsAtLive = !process.env.DATABASE_URL?.trim() && !config.databaseUrl
    && config.embeddedPostgresDataDir.startsWith(liveDir);
  if (pointsAtLive && !process.argv.includes("--allow-live")) {
    throw new Error(`This would write to the live data in ${liveDir}. Use a sandbox (--data-dir) or pass --allow-live in John's release.`);
  }
  const dbUrl =
    process.env.DATABASE_URL?.trim()
    || config.databaseUrl
    || resolveEmbeddedPostgresConnectionString({ dataDir: config.embeddedPostgresDataDir, port: config.embeddedPostgresPort });
  const db = createDb(dbUrl);

  let customer: WebsiteTestCustomer | undefined;
  const siteId = parseFlag("--site");
  if (siteId) {
    const site = await websiteModuleService(db).getSite(companyId, siteId);
    if (!site) throw new Error(`Website site ${siteId} not found in company ${companyId}`);
    const { item } = await websiteDataBridgeService(db).get(site, "customers", GREATSTONE_TEST_CLIENT.websiteOrganisationId, {
      type: "system",
      id: "test-client-reset",
    });
    customer = { id: String(item.id), is_test_client: item.is_test_client };
  }

  const dryRun = !process.argv.includes("--apply");
  console.log(dryRun ? "Dry run: nothing is written. Pass --apply to write." : "Applying changes.");
  const result = await resetTestClient(db, { companyId, customer, dryRun });
  console.log(
    `- ${GREATSTONE_TEST_CLIENT.name} (${result.created ? "new" : result.organisationId}): `
      + `${result.casesRemoved} case(s) and ${result.contactsRemoved} contact(s) removed, `
      + `${result.contactsAdded} website people linked`,
  );
  console.log("Test client reset complete.");
  process.exit(0);
}

void main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Test client reset failed: ${message}`);
  process.exit(1);
});

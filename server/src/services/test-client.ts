// The Greatstone Test Client (GRE-2637, GRE-2646). The website owns the test
// customer and its people (greatstone-website scripts/greatstone-test-client.json,
// PR #365). GSAM mirrors it as one marked organisation linked by the website
// customer id, and its people as contacts that hold only the website user id:
// no second login, email or password. Every CRM pipeline, report and digest
// total leaves it out through `notTestClient`.
import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { organisationContacts, organisations, pipelineCases, type Db } from "@greatstone/db";

/** Ids copied from the website fixture. Names are the fixture's test names; no emails. */
export const GREATSTONE_TEST_CLIENT = {
  websiteOrganisationId: "050a4d9d-ecb2-4e61-ad24-8b35cf8cbbc2",
  name: "Greatstone Test Client (TEST DATA)",
  people: [
    { websiteUserId: "f0c8c1b0-ed5e-489a-bde7-7ab9c6ff87ae", name: "Test Client Alpha One", role: "Team Alpha admin" },
    { websiteUserId: "714108b3-28c1-4779-a01c-ea17ee1df912", name: "Test Client Alpha Two", role: "Team Alpha member" },
    { websiteUserId: "ec9cc1a6-1aae-400f-bba4-5b4663557ed4", name: "Test Client Alpha Three", role: "Team Alpha member" },
    { websiteUserId: "1b73cc31-1d39-485e-9161-491a3d18c18b", name: "Test Client Beta One", role: "Team Beta member" },
    { websiteUserId: "48feeabf-3058-4831-bc11-762efb17ad39", name: "Test Client Beta Two", role: "Team Beta member" },
    { websiteUserId: "86c3ad8a-722b-4c8d-bba5-dd5ce16e2ab5", name: "Test Client Beta Three", role: "Team Beta member" },
  ],
} as const;

/**
 * True when this organisation id (on a case or timeline entry) is not the test client. Fails closed: an
 * organisation whose marker is not plainly false, or that is linked to the
 * website test customer without the marker, counts as the test client.
 */
export function notTestClient(organisationId: AnyPgColumn | SQL): SQL {
  return sql`not exists (select 1 from ${organisations} tc_org where tc_org.id = ${organisationId} and (tc_org.is_test_client is not false or tc_org.website_organisation_id = ${GREATSTONE_TEST_CLIENT.websiteOrganisationId}))`;
}

/** The website's customer record as the bridge `/customers` export gives it. */
export type WebsiteTestCustomer = { id: string; is_test_client?: unknown };

export class TestClientMarkerError extends Error {}

/**
 * Refuses unless the website marks this customer as the test client. A missing
 * marker is a refusal too (fail closed), so a real customer is never mirrored.
 */
export function assertWebsiteTestCustomer(customer: WebsiteTestCustomer) {
  if (customer.id !== GREATSTONE_TEST_CLIENT.websiteOrganisationId) {
    throw new TestClientMarkerError(`Website customer ${customer.id} is not the Greatstone Test Client`);
  }
  if (customer.is_test_client !== true) {
    throw new TestClientMarkerError(
      "The website customer has no is_test_client marker. Update the website bridge (greatstone-website PR #365) before mirroring.",
    );
  }
}

export type TestClientResetResult = {
  organisationId: string;
  created: boolean;
  casesRemoved: number;
  contactsRemoved: number;
  contactsAdded: number;
};

/**
 * Mirrors the test client into one company and clears what QA left on it:
 * its pipeline cases and contacts. Touches only the organisation linked to the
 * website test customer; refuses if a real (unmarked) organisation holds that link.
 */
export async function resetTestClient(
  db: Db,
  input: { companyId: string; customer?: WebsiteTestCustomer; dryRun?: boolean },
): Promise<TestClientResetResult> {
  if (input.customer) assertWebsiteTestCustomer(input.customer);
  const { companyId } = input;
  const fixture = GREATSTONE_TEST_CLIENT;

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: organisations.id, isTestClient: organisations.isTestClient })
      .from(organisations)
      .where(and(eq(organisations.companyId, companyId), eq(organisations.websiteOrganisationId, fixture.websiteOrganisationId)))
      .limit(1);
    if (existing && !existing.isTestClient) {
      throw new TestClientMarkerError(
        `Organisation ${existing.id} is linked to the website test customer but is not marked as the test client. Unlink it by hand first.`,
      );
    }

    const caseIds = existing
      ? (await tx
          .select({ id: pipelineCases.id })
          .from(pipelineCases)
          .where(and(eq(pipelineCases.companyId, companyId), eq(pipelineCases.organisationId, existing.id))))
          .map((row) => row.id)
      : [];
    const contactIds = existing
      ? (await tx
          .select({ id: organisationContacts.id })
          .from(organisationContacts)
          .where(and(eq(organisationContacts.companyId, companyId), eq(organisationContacts.organisationId, existing.id))))
          .map((row) => row.id)
      : [];
    const result: TestClientResetResult = {
      organisationId: existing?.id ?? "(new)",
      created: !existing,
      casesRemoved: caseIds.length,
      contactsRemoved: contactIds.length,
      contactsAdded: fixture.people.length,
    };
    if (input.dryRun) return result;

    if (caseIds.length > 0) await tx.delete(pipelineCases).where(inArray(pipelineCases.id, caseIds));
    if (contactIds.length > 0) await tx.delete(organisationContacts).where(inArray(organisationContacts.id, contactIds));

    const now = new Date();
    const [organisation] = existing
      ? await tx
          .update(organisations)
          .set({ name: fixture.name, status: "client", archivedAt: null, updatedAt: now })
          .where(eq(organisations.id, existing.id))
          .returning({ id: organisations.id })
      : await tx
          .insert(organisations)
          .values({
            companyId,
            name: fixture.name,
            status: "client",
            websiteOrganisationId: fixture.websiteOrganisationId,
            isTestClient: true,
            notes: "QA test data mirrored from the website (GRE-2646). Left out of every CRM total. Reset with pnpm test-client:reset.",
          })
          .returning({ id: organisations.id });

    await tx.insert(organisationContacts).values(
      fixture.people.map((person) => ({
        companyId,
        organisationId: organisation!.id,
        name: person.name,
        role: person.role,
        websiteUserId: person.websiteUserId,
      })),
    );
    result.organisationId = organisation!.id;
    return result;
  });
}

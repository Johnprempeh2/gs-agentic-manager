import fs from "node:fs/promises";
import path from "node:path";
import { expect, test, type APIRequestContext } from "@playwright/test";

// GRE-9594: response-size budget for GET /api/issues/:id on a busy task. Since
// GRE-9593 the issue read carries at most 20 related tasks each way plus
// outboundTotal/inboundTotal; the rest pages from /related-work. This seeds a
// task with more related tasks than that each way, records the response bytes
// of the busy task and of a plain task, and fails when the busy task passes the
// budget. Bytes are the decoded JSON body, so compression does not hide growth.
const PREVIEW_LIMIT = 20;
const requestedRelated = Number(process.env.GSAM_ISSUE_PERF_BUSY_RELATED ?? 50);
const RELATED = Number.isFinite(requestedRelated) ? Math.max(PREVIEW_LIMIT + 1, Math.floor(requestedRelated)) : 50;
// Baseline 2026-12-22 (README): busy task 16,063 bytes, plain task 2,991 bytes,
// the same on every sample. 20 KiB leaves about 27% for new fields; an
// uncapped read of the same task is 35,041 bytes and fails it.
const DEFAULT_BUDGET_BYTES = 20 * 1024;
const BUDGET_BYTES = Number(process.env.GSAM_ISSUE_PERF_BUSY_PAYLOAD_BUDGET_BYTES ?? DEFAULT_BUDGET_BYTES);
const RUNS = 5;
const OUTPUT_DIR = process.env.GSAM_ISSUE_PERF_OUTPUT_DIR
  ? path.resolve(process.env.GSAM_ISSUE_PERF_OUTPUT_DIR, "payload")
  : path.resolve(process.cwd(), "test-results/issue-detail-perf/payload");

type CreatedIssue = { id: string; identifier: string };

async function createIssue(request: APIRequestContext, companyId: string, title: string, description: string): Promise<CreatedIssue> {
  const response = await request.post(`/api/companies/${companyId}/issues`, {
    data: { title, description, status: "todo", priority: "medium" },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return response.json();
}

async function issueBytes(request: APIRequestContext, issueId: string) {
  const sizes: number[] = [];
  let body: any = null;
  for (let run = 0; run < RUNS; run += 1) {
    const response = await request.get(`/api/issues/${issueId}`);
    expect(response.ok(), await response.text()).toBe(true);
    const buffer = await response.body();
    sizes.push(buffer.length);
    body = JSON.parse(buffer.toString("utf8"));
  }
  return { sizes, maxBytes: Math.max(...sizes), body };
}

test("busy task issue GET stays within the payload budget", async ({ request }) => {
  test.setTimeout(10 * 60_000);
  await fs.mkdir(OUTPUT_DIR, { recursive: true });

  const companyResponse = await request.post("/api/companies", { data: { name: `Payload Perf ${Date.now()}` } });
  expect(companyResponse.ok(), await companyResponse.text()).toBe(true);
  const company = await companyResponse.json();
  for (const step of ["start", "practice/clear"]) {
    const response = await request.post(`/api/companies/${company.id}/onboarding/me/${step}`);
    expect(response.ok(), await response.text()).toBe(true);
  }

  const context = "Context line for the task. ".repeat(8);
  const plain = await createIssue(request, company.id, "Plain task for the payload baseline", `A task with no related work.\n\n${context}`);
  const busy = await createIssue(request, company.id, "Busy task with many related tasks", `A task many others point at.\n\n${context}`);

  // Inbound: each of these mentions the busy task.
  for (let index = 1; index <= RELATED; index += 1) {
    await createIssue(request, company.id, `Inbound related task ${index}`, `Follows on from ${busy.identifier}.\n\n${context}`);
  }
  // Outbound: the busy task mentions each of these.
  const outbound: CreatedIssue[] = [];
  for (let index = 1; index <= RELATED; index += 1) {
    outbound.push(await createIssue(request, company.id, `Outbound related task ${index}`, `Picked up from the busy task.\n\n${context}`));
  }
  const patch = await request.patch(`/api/issues/${busy.id}`, {
    data: { description: `A task many others point at.\n\n${context}\n\nRelated: ${outbound.map((issue) => issue.identifier).join(", ")}` },
  });
  expect(patch.ok(), await patch.text()).toBe(true);

  const plainResult = await issueBytes(request, plain.id);
  const busyResult = await issueBytes(request, busy.id);

  // The seed must really be busy, or the budget would pass for the wrong reason.
  const relatedWork = busyResult.body.relatedWork;
  expect(relatedWork.outboundTotal, "outbound related tasks seeded").toBe(RELATED);
  expect(relatedWork.inboundTotal, "inbound related tasks seeded").toBe(RELATED);

  const report = {
    measuredAt: new Date().toISOString(),
    relatedEachWay: RELATED,
    runs: RUNS,
    budgetBytes: BUDGET_BYTES,
    plainIssueBytes: plainResult.maxBytes,
    busyIssueBytes: busyResult.maxBytes,
    plainIssueSamples: plainResult.sizes,
    busyIssueSamples: busyResult.sizes,
    status: busyResult.maxBytes <= BUDGET_BYTES ? "pass" : "over",
  };
  await fs.writeFile(path.join(OUTPUT_DIR, "payload.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));

  expect(
    busyResult.maxBytes,
    `GET /api/issues/:id for a task with ${RELATED} related tasks each way is ${busyResult.maxBytes} bytes, over the ${BUDGET_BYTES}-byte budget`,
  ).toBeLessThanOrEqual(BUDGET_BYTES);
  expect(relatedWork.outbound.length).toBe(PREVIEW_LIMIT);
  expect(relatedWork.inbound.length).toBe(PREVIEW_LIMIT);
});

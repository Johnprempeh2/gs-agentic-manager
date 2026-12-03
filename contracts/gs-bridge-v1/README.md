# gs-bridge-v1: how GSAM signs a call to the website's admin API

GRE-2323. This folder is part of the GSAM and website contract (`contracts/README.md`, GRE-2633). Change it
only in `gs-agentic-manager`; the website vendors it with `contracts/check.mjs --vendor`. Both test suites check
against `vectors.json`.

## Keys

- Each capability has its own Ed25519 key pair, and staging and live use different keys. GSAM makes the pair and keeps the private key as a company secret.
- The site holds only the public keys, in `GSAM_BRIDGE_KEYS`. This is a JSON list of `{ "kid", "capability", "publicKey", "notAfter"? }`, where `publicKey` is the raw 32-byte key in base64url. A `kid` is lower case, 3 to 64 characters, for example `stg-read-2026-10`.
- `capability` is `read`, `write` or `refund_request`. `read` is accepted only for `GET`. `write` is accepted on typed write routes, including the Deep Dive sync below and the interview routes in `gs-interview-v1/README.md`; writes use `gs-bridge-v2` and `X-GS-Bridge-Idempotency-Key`.
- To rotate a key: list both keys, move GSAM to the new one, then remove the old one. To revoke a key: remove it and redeploy.
- `GSAM_BRIDGE_ALLOWED_IPS` is optional: a comma-separated list of exact client IPs. It is off when empty.

## Request headers

| Header | Value |
|---|---|
| `X-GS-Bridge-Key` | the kid |
| `X-GS-Bridge-Time` | unix seconds; must be within 60 s of the site's clock and the database's clock |
| `X-GS-Bridge-Nonce` | 16 random bytes, base64url (22 characters); a nonce works once per kid |
| `X-GS-Bridge-Actor` | `agent:<id>`, `user:<id>`, or `system:<id>` for GSAM's own scheduled reads; the id is `[A-Za-z0-9_-]{1,64}` |
| `X-GS-Bridge-Run` | optional GSAM run id (uuid) |
| `X-GS-Bridge-Signature` | Ed25519 signature of the canonical string, base64url |

## Canonical string

These nine lines are joined by `\n`, with no trailing newline:

```
gs-bridge-v1
<METHOD, upper case>
<host, lower case, with the port if one is given>
<path>[?<canonical query>]
<time>
<nonce>
<actor>
<run, or ->
<sha256 hex of the body bytes; GET signs the hash of "">
```

To build the canonical query, decode the query as `URLSearchParams` does. Sort the pairs by name, then by value, comparing code units. Encode each name and value with `encodeURIComponent`, and also encode `!'()*`. Join the pairs with `&`. Leave out the `?` when there are no pairs.

## Answers

- A list returns `{ items, nextCursor }`. The cursor is opaque, and `null` ends the read. A get returns `{ item }`.
- An error returns `{ error: { code } }` only. The codes are `bad_key`, `expired`, `bad_signature` and `replay` (401), `capability_denied` and `ip_denied` (403), `not_found` (404), `bad_request` (400) and `unavailable` (503).

## Client activity outbox (GRE-2635)

The website records each client event in an append-only outbox **in the same database transaction as the action**. It never calls GSAM. Assign the outbox sequence under a transaction-held counter-row lock, so sequence order is commit order. A normal database `nextval()` is unsafe: transaction 2 can commit sequence 2 while transaction 1 still holds sequence 1, then GSAM can skip sequence 1. GSAM calls `GET /api/admin/v1/activity-events?cursor=<decimal>&limit=100` with its existing `read` key. The website returns `{ "items": [...], "nextCursor": "<decimal>" }` in ascending sequence order. A fresh reader sends `cursor=0`. The site returns only committed rows with sequence greater than the supplied cursor; it must not delete or hide a row before GSAM has read it. An empty page returns the supplied cursor. `nextCursor` always names the last returned row, even if the page is shorter than the limit.

The shared schema is `packages/shared/src/website-activity.ts` in GSAM; copy/publish the exact schema for the website build. Each item has `sequence` (positive decimal string), `id` (stable UUID), `organisationId` (website UUID), `kind`, `subjectId` (short opaque record ID), `label` (short display label), and `occurredAt` (ISO timestamp with offset). The 15 permitted kinds are in that schema. Labels must describe the action only, for example `Interview started`; never put interview answers, document content, enquiry messages, personal details, invoice amounts, or other payloads in events.

The outbox sequence is global per site, including all organisations. GSAM keeps one cursor per site and stores rows keyed by company, site and source sequence. It commits the page and cursor together; an interrupted pull retries the same page. The source event ID is also unique per site, so conflicting duplicates fail without advancing the cursor. A site must not advance `nextCursor` beyond its last returned event or return rows out of order.

## Fixed release checks (GRE-2813)

All three calls are signed `GET` requests with the site's `read` key. GSAM checks company, site and `website:view` before signing. Callers cannot choose an upstream path or URL.

- `GET /api/admin/v1/health` returns `{ ok: true, kid, capability: "read", serverTime, schema: "gs-bridge-v1", siteContract: 1 }`. GSAM returns the fresh body for a release check; its older status summary can remain cached.
- `GET /api/admin/v1/activity-events?cursor=<decimal>&limit=<1..100>` returns `{ items, nextCursor }`. The decimal cursor starts at `0`; `nextCursor` is the last returned sequence, or the input cursor if the page is empty. Each item has `sequence`, `id`, `organisationId`, `kind`, `subjectId`, `label` and `occurredAt`. No other item fields pass through the GSAM proxy.
- `GET /api/admin/v1/schema` returns exactly `{ "tables": { "billing_lines": true|false, "client_activity_outbox": true|false } }`. It checks those two fixed table names and returns no rows. An absent table is `false`; an unavailable database is `503`, never `false`. The website implementation belongs to GRE-2816.

## Deep Dive sync (GRE-2439)

The public site never queries GSAM. GSAM pushes one client's Deep Dive snapshot, and the site calls back when a
client answers a document request. Staging only until John's release card says otherwise; test data only.

### Tenant

- The tenant is one GSAM client engagement. `tenantId` is GSAM's client id (a uuid). The site maps its own
  customer accounts to a `tenantId`; a signed-in customer sees only the snapshot of their tenant.
- One site key and one write key belong to one site, so to one GSAM company. A tenant of another company is never
  sent and never accepted.

### Push: GSAM to the site

`PUT /api/admin/v1/deep-dive/tenants/:tenantId`, signed as above with a `write` key (`stg-write-...`). The body is
JSON; the canonical string signs the sha256 of its exact bytes. The site checks that `body.tenantId` equals the path.

The body is the whole snapshot of that tenant. The site replaces everything it held for the tenant with it: an item
that is missing from a later push was unshared (or a deliverable withdrawn) and must be removed. A retry sends the
same snapshot, so a PUT twice is the same as once.

```
{
  "schema": "gs-deep-dive-sync-v1",
  "tenantId": "<uuid>", "tenantName": "...", "generatedAt": "<iso>",
  "items": [{ "id", "type", "key", "title", "summary", "status", "fields", "parentId", "updatedAt" }],
  "files": [{ "id", "itemId", "title", "kind", "status": "held" | "missing", "heldAt" }],
  "documentRequests": [{ "id", "title", "note", "itemIds", "status": "open" | "received", "receivedAt", "createdAt" }],
  "deliverables": [{ "id", "title", "version", "status": "published" | "accepted", "publishedAt", "acceptedAt" }],
  "findings": [{ "id", "streamItemId": "<Shared stream id>" | null, "statement", "status": "proposed" | "validated" | "rejected" | "superseded", "evidenceCount", "supersedesId": "<finding id>" | null, "updatedAt" }],
  "opportunities": [{ "id", "ref", "title", "statement", "desiredOutcome", "status": "draft" | "refined" | "validated", "findingIds": ["<finding id>"], "streamItemIds": ["<Shared stream id>"], "updatedAt" }],
  "kpis": [{ "id", "title", "definition", "scope": "company" | "division" | "department" | "team" | "individual", "unit", "direction": "up" | "down" | "steady", "baseline", "baselinePeriod", "target", "opportunityIds": ["<opportunity id>"], "updatedAt" }]
}
```

- Only Shared items are sent. A Shared item whose parent is Internal is sent with `parentId: null`.
- Only files and document requests linked Shared to a Shared item are sent.
- Only deliverables that are published or accepted are sent; metadata only, no file content in this step.
- The three additive arrays are always present, empty when there are no Shared records. Links name records in this same payload. KPI readings are not in v1; the site shows baseline and target only.
- The site answers `{ "ok": true, "tenantId": "<uuid>" }`, or an error as below.

### Call back: the site to GSAM

`POST <gsam>/api/website-bridge/v1/tenants/:tenantId/document-requests/:requestId/answer`

- Signed with the site's own Ed25519 key, the same headers and canonical string as above. The site keeps the
  private key; a person with Publish rights registers the public key and its id in GSAM with
  `PUT /api/companies/:companyId/website/sites/:siteId/data-bridge/site-key` `{ "keyId", "publicKey" }`. GSAM's
  write key is made with `POST .../data-bridge/key` `{ "environment": "stg", "capability": "write" }`; its public
  key goes in the site's `GSAM_BRIDGE_KEYS` with `capability: "write"`. The host in the canonical
  string is the Host header GSAM receives (or GSAM's public address).
- `X-GS-Bridge-Actor` is `client:<customerId>`: the website customer who answered. It must equal
  `answeredBy.customerId` in the body.
- Body:

```
{ "answerId": "<site's id, [A-Za-z0-9_-]{1,80}>",
  "answeredBy": { "customerId": "<[A-Za-z0-9_-]{1,64}>", "name": "..." | null, "email": "..." | null },
  "note": "..." | null, "fileName": "..." | null }
```

- GSAM marks the request received with its own time and the answering client, and shows it on the Deep Dive
  "Evidence and files" screen. The same `answerId` again changes nothing. The file stays on the site in this step.
- Answer: `{ "ok": true, "requestId", "receivedAt" }`. Errors are `{ "error": { "code" } }` only: `bad_key`,
  `expired` (outside 60 s), `bad_signature`, `replay` (401); `bad_request` (400); `not_found` (404: the tenant is
  not a client of the site's company, or the request was never sent to that tenant).

### v2: keyed by the website organisation, with the engagement stage (GRE-2896, contract 3)

v1 is keyed by GSAM's case id. John's one-client-id rule (25 Oct) keys every client record on the bridge by the
website organisation id: the site's `customers.id`, the same `organisationId` as the access routes above. v2 keys the
snapshot that way and adds the client's GSAM engagement stage. v1 is unchanged and stays until the site speaks v2;
then GSAM stops sending v1 in a later change.

`PUT /api/admin/v1/deep-dive/organisations/:organisationId`, signed as the v1 push with a `write` key. The site checks
that `body.organisationId` equals the path and answers `{ "ok": true, "organisationId" }`.

```
{
  "schema": "gs-deep-dive-sync-v2",
  "organisationId": "<website customers.id>",
  "tenantId": "<GSAM case uuid>" | null, "tenantName": "..." | null, "generatedAt": "<iso>",
  "engagementStage": { "stageId": "<uuid>", "key", "name", "kind": "working" | "review" | "done" | "cancelled", "updatedAt": "<iso>" } | null,
  "engagementStageMissing": null | "no_case" | "ambiguous_case",
  "items", "files", "documentRequests", "deliverables", "findings", "opportunities", "kpis": as v1
}
```

- **Identity.** GSAM's organisation record holds the website organisation id (`organisations.website_organisation_id`,
  set only by a person who picks it from the website's customers). GSAM sends a snapshot only for a website
  organisation linked to an organisation of the site's own company; any other id is not found and nothing is sent.
- **Which case.** GSAM's cases of that organisation, leaving out retired ones. One open case is the engagement. With
  no open case, a single finished one still is (its stage is then `done` or `cancelled`). Otherwise there is no case
  (`no_case`) or more than one (`ambiguous_case`). GSAM never guesses between two cases.
- **Stage.** `pipeline_cases.stage_id` joined to `pipeline_stages`. `key` is configured per pipeline, so it is not a
  fixed list: show `name`, and use `kind` for any logic. `updatedAt` is when the case last moved into this stage, or
  when the case was made if it never moved; it is not when the stage's settings changed.
- **No stage.** `engagementStage` is null exactly when `engagementStageMissing` names why. With `no_case`, `tenantId`
  and `tenantName` are null and every array is empty, so the site clears what it held and shows no stage. A push is
  refused in GSAM with `ambiguous_case` (the site keeps what it had); the GSAM preview shows the reason. The site never
  works out a stage from items, files, deliverables or interview progress.
- **How the stage changes.** A person (or an agent allowed to) moves the case in GSAM: `POST /api/cases/:caseId/transition`
  `{ "toStageKey" }`, recorded as a `transitioned` or `transition_forced` case event. The next push, a whole snapshot,
  carries the new stage. There is no separate stage call.
- **Document requests.** The call back above is unchanged: it names the snapshot's `tenantId` (the GSAM case).
- GSAM's side: `GET .../deep-dive-sync/organisations/:websiteOrganisationId/preview` (website:view) shows exactly what
  `POST .../deep-dive-sync/organisations/:websiteOrganisationId` (website:publish, people only) sends.

## People and access (GRE-4082)

Signed as above. Reads use a `read` key. Changes use a `write` key with the `gs-bridge-v2` idempotency key, as every
write route does. A retry with the same key and body gets the same answer and changes nothing.

### Who may change access

Every change below is **people only**. The actor must be `user:<id>`. An `agent:` or `system:` actor gets
`403 { "error": { "code": "denied" } }`. The refusal is audited and nothing changes. The site function refuses
first, and the database refuses again, reading the actor from the audit row and not from the request. This holds
until John answers on GRE-4079 which access changes an agent may make. Reads are open to any actor.

The acting GSAM actor (`X-GS-Bridge-Actor`, and `X-GS-Bridge-Run` when given) is stored on the audit row of every
call. Each change also stores the row before and after it, linked to that audit row.

### Reads

| Route | Answer |
|---|---|
| `GET /api/admin/v1/access/staff` | `{ items: [Staff], nextCursor: null }`, by email |
| `GET /api/admin/v1/access/portal-approvers` | `{ items: [Approver], nextCursor: null }`, oldest first |
| `GET /api/admin/v1/access/clients/:customerId/members` | `{ items: [Member], nextCursor: null }`, oldest first. `404 not_found` when the client organisation is not this site's, or is deleted |

They take no query parameters (`400 bad_request`). Each list is one page; `nextCursor` is always `null`.

```
Staff    { "id", "email", "name", "role": "owner" | "admin" | "editor" | "sales" | "viewer", "isActive",
           "canSignIn", "portalApprover", "lastLoginAt", "updatedAt" }
Approver { "staffId", "email", "name", "label", "staffActive", "addedAt" }
Member   { "membershipId", "organisationId", "userId" | null, "email", "name", "role": "admin" | "member",
           "isPrimary", "createdAt", "updatedAt" }
```

`id` and `staffId` are the website's staff id. `organisationId` is the website's client organisation (a `customers`
row), the same id `POST /customers/:id/users` uses. `userId` is the client's sign-in id, or `null` for a contact
with no sign-in.

### Changes (write key, people only)

| Route | Body | Answer |
|---|---|---|
| `PATCH /api/admin/v1/access/staff/:staffId` | `{ "role" }` | `200 { item: Staff }` |
| `PUT /api/admin/v1/access/portal-approvers/:staffId` | `{ "label" }`, 1 to 100 characters | `201 { item: Approver }` when added, `200` when it was there (the label is updated) |
| `DELETE /api/admin/v1/access/portal-approvers/:staffId` | none | `200 { "staffId", "removed": true }` |
| `POST /api/admin/v1/access/clients/:customerId/members` | `{ "email", "name", "role" }` | `201 { item: Member }` when added, `200` when already a member with that role |
| `PATCH /api/admin/v1/access/clients/:customerId/members/:membershipId` | `{ "role" }` | `200 { item: Member }` |
| `DELETE /api/admin/v1/access/clients/:customerId/members/:membershipId` | none | `200 { "membershipId", "organisationId", "removed": true }` |

Rules the site holds:

- **Staff role.** The organisation always keeps one active owner. Moving the last active owner to another role is
  `409 conflict`. The same role again is `200` and changes nothing. Staff are not added or removed here.
- **Portal approver.** Only live, active staff of this organisation who have a sign-in can be an approver. Otherwise
  the answer is `409 conflict`, or `404 not_found` for an unknown staff id or one in another organisation. Removing
  someone who is not an approver is `404`. Approving and publishing a document still needs the approver's own
  website sign-in (039); being listed here does not let GSAM publish.
- **Client member, add.** This makes the sign-in (no password; the person signs in from the reset or verification
  email) and the membership, as `POST /customers/:id/users` does. A staff email is `409`. A person who already
  belongs to another client organisation is `409`. Someone who is already a member with another role is `409`
  (change the role with `PATCH`).
- **Client member, change role or remove.** The membership must belong to the client organisation in the path.
  If not, the answer is `404`. Remove ends the membership: the person keeps their sign-in but no longer sees the
  company. Adding them again later links the same membership.

Errors are `{ "error": { "code" } }` only: `bad_request` (400), `denied` (403: an agent or system actor),
`capability_denied` (403: not a write key), `not_found` (404), `conflict` (409), `idempotency_mismatch` (409), and
the signing errors above.

### Not covered here

- `POST /api/admin/v1/customers/:id/users` (GRE-2631) still lets an agent create a client sign-in and membership. This
  route is older than this change and is not changed by it. Whether an agent keeps that right depends on John's
  answer on GRE-4079.

## Portal documents (GRE-4081)

The website side: Johnprempeh2/greatstone-website, migration `067_bridge_portal_documents`. GSAM's side (GRE-4083):
`/api/companies/:companyId/website/sites/:siteId/portal-documents/*`, drafts for `website:edit` (agents may), approve
and publish and withdraw for a signed-in person with `website:publish` only.

The studio's Client portal actions, for GSAM. All are signed with a `write` key (gs-bridge-v2: the idempotency key
header is required). `X-GS-Bridge-Actor` is the GSAM actor who acts (`agent:<id>` or `user:<id>`); the site reads it
from the audit row it opens, never from the body. `X-GS-Bridge-Run` is recorded on the document and in the portal audit.

| Route | Who | Body |
|---|---|---|
| `POST /api/admin/v1/portal-documents` | any actor | `customerId` (uuid, a client of the site), `kind`, `title`, and optional `series`, `summary`, `body`, `demos`, `action`, `confirmationText`, `signatoryEmail` |
| `PATCH /api/admin/v1/portal-documents/:id` | any actor; drafts only | `expectedRowVersion` and one or more of `title`, `summary`, `body`, `demos`, `action`, `confirmationText`, `signatoryEmail` (null clears) |
| `POST /api/admin/v1/portal-documents/:id/submit` | any actor; draft to pending_approval | `expectedRowVersion` |
| `POST /api/admin/v1/portal-documents/:id/return-to-draft` | any actor; pending_approval to draft | `expectedRowVersion` |
| `POST /api/admin/v1/portal-documents/:id/approve-and-publish` | a person who is a registered portal approver | `expectedContentSha256` (64 hex), optional `gsamApprovalRef` (up to 200 characters) |
| `POST /api/admin/v1/portal-documents/:id/withdraw` | a person; published to withdrawn | `expectedRowVersion` |

- `kind` is one of `engagement_pack`, `nda`, `gita`, `terms`, `pre_read`, `north_star`, `investigation_plan`, `gdxp`.
  `action` is `none`, `accept` or `agree_in_principle`; a document with an action needs `confirmationText` before submit.
- `body` is `{ "sections": [{ "id", "title", "html" }] }`: up to 60 sections, html up to 100,000 characters each, only
  the tags `p h2 h3 h4 h5 h6 ul ol li strong em b i a br blockquote code pre span hr`, links to `https://` or `mailto:`,
  and a plain `class`. Anything else is refused (400), not rewritten. `demos` is `[{ "label", "url" (https), "note",
  "afterSection" }]`, up to 20. These are the portal MCP's rules.
- `series` (create only) starts the next version of an existing document of the same client. When the new version is
  published, the published one before it becomes `superseded`.
- These routes take a body up to 1 MB; other writes stay at 64 KB.
- Lifecycle: `draft` → `pending_approval` (the site computes `content_sha256` and freezes the content) →
  `published` (approve and publish) → `withdrawn`. Only a draft is edited; a published document changes by a new version.
- **Approve and publish** is refused (`403 denied`) unless the actor is `user:<id>` and the site links that id to a
  registered portal approver who is active staff. The link is a row in `portal_bridge_approvers` that John adds by hand
  on each site's database; no key, agent or migration can add one. Today the only approver is John. The fingerprint must
  equal `expectedContentSha256` (else `409 conflict`); each version is approved once.
- **Withdraw** is refused (`403 denied`) to any actor that is not `user:`.
- Answer: `{ "item": <document> }` (201 for create, else 200); approve and publish also returns `"approvalId"`.
  The document is `id, customer_id, kind, series, version, title, summary, body, demos, pdf_sha256, has_pdf, action,
  confirmation_text, signatory_email, status, content_sha256, approval_id, created_by_kind, created_run_id,
  published_at, withdrawn_at, created_at, updated_at, row_version`. `created_by_kind` is `agent` or `staff` (a person).
  No PDF path and no website user id.
- Errors: `bad_request` (400), `denied` (403), `not_found` (404: no such document, or another organisation's, or a
  client or series of another client), `conflict` (409: wrong status, stale `expectedRowVersion`, wrong fingerprint,
  already approved; the answer adds `"current": <document>`), `idempotency_mismatch` (409), and the signing errors above.
  No new error codes.
- Reads: `GET /api/admin/v1/portal-documents[/:id]` (read key) now also returns `content_sha256`, `row_version` and
  `approval_id`, so GSAM can edit and approve a document the studio made. `body` stays on the site for the read key.
- The PDF of a document is not written through the bridge yet (studio or portal MCP only).

## Commerce settings (GRE-4782)

Signed as above. Every route here is a change and uses a `write` key with the `gs-bridge-v2` idempotency key. A
retry with the same key and body gets the same answer and changes nothing. A `read` key gets
`403 capability_denied`; an unknown kid gets `401 bad_key`.

The acting GSAM actor (`X-GS-Bridge-Actor`, and `X-GS-Bridge-Run` when given) is stored on the audit row of every
call, with the outcome. Each change also stores the row before and after it, linked to that audit row, except:
a licence key is never stored in the log, and enquiries and front door leads log only their status and row version
(they hold personal data; a deleted lead leaves no copy).

### Who may do what

**People only** (John, 5 Nov: anything that emails a client, changes money, or issues or revokes a licence key goes
through a person's approval card in GSAM, like refunds). The actor must be `user:<id>`. An `agent:` or `system:`
actor gets `403 { "error": { "code": "denied" } }`; the refusal is audited and nothing changes. The site refuses
first and the database refuses again, reading the actor from the audit row. GSAM shows the agent's request as an
approval card and calls the route as the person who approves it.

- the licence-issued email; a portal receipt "send again"
- issuing a licence; changing its `licenceKey` or `downloadUrl`; revoking or re-issuing it
- setting a client's `tierId` (it sets the client's prices), on create or edit
- sharing or unsharing a timeline item; editing or deleting an item that is shared (the client sees it)
- deleting a front door lead (personal data)

Everything else is a plain status or record edit that any actor may make.

### Routes

`(P)` = people only. `v` = optional `expectedRowVersion`: when given and stale, `409 conflict`.

| # | Setting | Route | Body | Answer |
|---|---|---|---|---|
| 1 | Order status | `PATCH /api/admin/v1/orders/:id` | `{ "status", v }`, status `pending`, `confirmed`, `fulfilled` or `cancelled` | `200 { item: Order }` (as `GET /orders/:id`) |
| 1 | Licence-issued email (P) | `POST /api/admin/v1/orders/:id/notify-licence` | none | `200 { item: Order, email }` |
| 2 | Enquiry or lead status | `PATCH /api/admin/v1/enquiries/:id` | `{ "status", v }`, status `new`, `contacted` or `closed` | `200 { item: { id, status, rowVersion, updatedAt } }` |
| 2 | Lead delete (P) | `DELETE /api/admin/v1/enquiries/fd-:uuid` | none | `200 { "id", "deleted": true }` |
| 3 | Client company, create | `POST /api/admin/v1/customers` | `{ "name", slug?, domain?, billingCurrency?, notes?, tierId? (P) }` | `201 { item: Customer }` |
| 3 | Client company, edit | `PATCH /api/admin/v1/customers/:id` | any of the same, `v` | `200 { item: Customer }` |
| 4 | Timeline item, add | `POST /api/admin/v1/customers/:id/engagements` | `{ "title", kind?, summary?, bodyHtml?, externalUrl?, occurredOn?, phase?, ownerName?, attendees?, tags?, pinned? }` | `201 { item: Engagement }`, always a draft |
| 4 | Timeline item, edit | `PATCH /api/admin/v1/engagements/:id` | any of the same, `v` (P when shared) | `200 { item: Engagement }` |
| 4 | Timeline item, delete | `DELETE /api/admin/v1/engagements/:id` | `v` only (P when shared) | `200 { item: Engagement }` (soft delete) |
| 4 | Share, unshare (P) | `POST /api/admin/v1/engagements/:id/share` and `/unshare` | `v` only | `200 { item: Engagement }`, status `shared` or `draft` |
| 5 | Licence, issue (P) | `POST /api/admin/v1/customers/:id/licences` | `{ "offeringName", licenceKey? \| downloadUrl?, orderId?, variantName?, seats?, expiresAt?, notes? }` | `201 { item: Licence }` |
| 5 | Licence, edit | `PATCH /api/admin/v1/licences/:id` | any of the same but `orderId`, `v` (P for `licenceKey`, `downloadUrl`) | `200 { item: Licence }` |
| 5 | Licence, revoke, re-issue (P) | `POST /api/admin/v1/licences/:id/revoke` and `/reissue` | `v` only | `200 { item: Licence }` |
| 6 | Customer tier, create | `POST /api/admin/v1/customer-tiers` | `{ "slug", "name", rank?, description? }` | `201 { item: Tier }` |
| 6 | Customer tier, edit | `PATCH /api/admin/v1/customer-tiers/:id` | any of the same (no row version on tiers: last write wins) | `200 { item: Tier }` |
| 7 | Receipt "send again" (P) | `POST /api/admin/v1/portal-acceptances/:id/resend` | none | `200 { item: { acceptanceId, status: "queued", attempts: 0, nextAttemptAt } }` |
| 8 | Activation steps | `PUT /api/admin/v1/vendors/:id/activation-steps` | `{ "activationSteps", "expectedRowVersion" }` | unchanged from GRE-3981; an agent changes only a draft vendor |

```
Customer   { id, slug, name, tier_id, domain, billing_currency, notes, created_at, updated_at, row_version }
Engagement { id, customer_id, kind, status: "draft" | "shared" | "archived", title, summary, body_html, external_url,
             occurred_on, phase, owner_name, attendees, tags, pinned, created_at, updated_at, deleted_at, row_version }
Licence    { id, customer_id, order_id, offering_name, variant_name, licence_key_last4, has_download_url, file_name,
             seats, status: "issued" | "revoked" | "expired", delivered_at, expires_at, notes, created_at, updated_at,
             row_version }
Tier       { id, slug, name, rank, description, created_at, updated_at }
```

An answer never holds a licence key: `licence_key_last4` only.

### Reads added

- `GET /api/admin/v1/engagements[?customer=&updatedSince=&cursor=&limit=]` and `GET /engagements/:id`: the client
  timeline, as `Engagement` (live items only).
- `GET /customers` and `GET /licences` now include `row_version`, for `expectedRowVersion`.

### Rules the site holds

- **Order status.** `refunded` is not accepted (money moves through refund requests and the Stripe webhook). A
  `cancelled` or `refunded` order does not change status: `409`. The same status again is `200` and changes nothing.
- **Licence-issued email.** The order needs a customer email and at least one live, issued licence, else `409`.
  The email is sent after the change commits, never holds the key, and links the client to their account.
  `email` is `sent`, `not_sent` (Resend refused it; send again with a new idempotency key) or `not_configured`.
  A replay of the same call answers `email: "sending"` and sends nothing.
- **Enquiries.** `:id` is the id the enquiry reads use: `si-<uuid>` (service enquiry) or `fd-<uuid>` (front door
  lead). `contacted` also stamps a lead's last-contacted time. Only a front door lead can be deleted, for good; a
  service enquiry delete is `404`.
- **Client company.** With no slug, one is made from the name. A slug in use is `409`. A tier must be a live tier
  of this site, else `400`. Name and slug cannot be blank. Clients are not deleted here.
- **Timeline.** New items are drafts; `status` is not a body field (`400`): use share and unshare. A `deliverable`
  or `recap` needs `bodyHtml` or `externalUrl` (`400`). `externalUrl` is http(s). Duplicate is a create with the
  copied fields. The client sees only shared items.
- **Licences.** Issuing needs a `licenceKey` or a `downloadUrl` (`400`); an `orderId` must be this client's order
  (`400`). Revoking a revoked licence, or re-issuing an issued one, is `409`. A `.lic` file upload stays in the
  studio.
- **Receipt "send again".** Queues the same receipt job again (same Resend idempotency key). A receipt that was
  sent, or is sending, is `409`. The portal audit names the GSAM person.

Errors are `{ "error": { "code" } }` only: `bad_request` (400), `denied` (403: an agent or system actor on a
people-only change), `capability_denied` (403: not a write key), `not_found` (404, also another site's row),
`conflict` (409, with `current` for an order), `idempotency_mismatch` (409), and the signature errors as above.

### GSAM's side (GRE-4783)

GSAM calls these through `POST|PATCH|DELETE /api/companies/:companyId/website/sites/:siteId/commerce/<path>`
(website:commerce), where `<path>` is the site's path after `/api/admin/v1/`. GSAM refuses an agent a people-only
change with `403 website_commerce_people_only` before any call to the site. An agent asks instead with
`POST .../commerce/change-requests` `{ method, path, body?, note?, issueId? }`: GSAM opens a
`commerce_change_request` card and changes nothing. A `licenceKey` or `downloadUrl` in the body goes to GSAM's vault;
the card shows a key's last four only. A person with website:commerce approves it, and GSAM sends the change as that
person, with an idempotency key from the card, then removes the vaulted key.

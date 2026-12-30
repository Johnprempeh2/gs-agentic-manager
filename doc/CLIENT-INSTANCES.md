# Client instances: run-book

One client, one instance (John, 28 Sep 2026, GRE-86). The edition is the pair
of values the instance starts with: `GSAM_MANAGED_CONFIG` and
`GSAM_HIDDEN_SETTINGS`, as in section 5 of the product brief on GRE-83.
Owner: Bedrock.

Script: `scripts/client-instance.sh` (code in `scripts/client-instance/`).
Run it from the release folder the instance must run (see "Where the code
runs"). The server runs from the same folder as the script you call.

## Rules

- Until John names on an issue where real client instances run and approves
  the first client, use sandbox folders and sandbox data only.
- Never use a folder under `~/GSAM/` or `~/.gsam/`, or port 3100, 3200 or
  54329. The script refuses them.
- Never write client names, client data, passwords or tokens into code,
  issues, pull requests or logs. Use a code, not a client name, for the folder.

## What one instance is

Everything is in one folder, `<root>`:

| Path | What |
| --- | --- |
| `client-instance.json` | edition, passed beta features, server port, database port |
| `instances/default/config.json` | app config: `authenticated` mode, loopback only |
| `instances/default/.env` | the instance's own auth secret (mode 600) |
| `instances/default/db/` | its own embedded database, on its own port |
| `instances/default/data/backups/` | its own backups (hourly, kept 30 days) |
| `instances/default/data/storage/`, `secrets/`, `logs/` | files, secrets key, logs |
| `server.log`, `server.pid` | the running server. `server.log` is mode 0600; on start, a log over 50 MB moves to `server.log.1` (3 old logs are kept). `status` shows its size (GRE-9025) |

The server gets a clean environment: nothing from your shell (agent tokens,
`DATABASE_URL`, `GSAM_HOME`) reaches it. It does keep your `HOME`, `PATH` and
`TMPDIR`, so call the script through `env -i` (below). An agent run has a
`TMPDIR` that is deleted when the run ends, and a `PATH` into `~/GSAM/live`.

### Prove two instances cannot reach each other (GRE-1362)

One sandbox test makes a sandbox hub and two Managed instances with the same
`create` command, then proves AT-3.1, AT-3.5 and AT-3.6 (GRE-1357): the two
differ only in root, ports, database, secrets and keys; neither port,
log-in, session, database password, backup, master key, off-host key or
fleet key of one works on the other; `/api/fleet` is 404 on a client
instance; and no signed check-in holds seeded business text or ids.

```sh
RESTIC=/path/to/restic scripts/client-instance/isolation.sandbox-test.sh <empty scratch dir>
```

The test needs restic. If it is not on the host, use the release binary
(tested with 0.17.3; pick the file for your OS and CPU):

```sh
curl -sSL -o restic.bz2 https://github.com/restic/restic/releases/download/v0.17.3/restic_0.17.3_linux_amd64.bz2
bunzip2 restic.bz2 && chmod +x restic && ./restic version
```

It ends with `ALL PASSED`, and stops all three instances. Run it after any
change to `create`, the backups, the off-host backups or the fleet channel.

Local backups are plain database dumps. On a host where every instance runs
as the same user (`gsam`), they are kept apart by folder and by the script's
path checks, not by a key. Secrets inside them stay encrypted with the
instance's own master key.

## Where the code runs

Each release tag gets its own clone, next to the instance folders, never in
`.gsam/worktrees/` (a worktree can be cleaned up and the instance then stops):

```sh
REL=/path/to/instances/releases/<tag>
git clone --branch <tag> <dev-checkout> "$REL"
git -C "$REL" remote set-url --push origin DISABLED
(cd "$REL" && pnpm install --frozen-lockfile && pnpm --filter @greatstone/plugin-sdk build)
```

`upgrade` makes this folder itself (below). Instances on the same tag share
its folder. Do not edit or `git pull` in it; a new release gets a new folder.
Call the script with a clean environment:

```sh
env -i HOME="$HOME" USER="$USER" LOGNAME="$USER" LANG=en_US.UTF-8 \
  PATH=/opt/homebrew/opt/node@24/bin:/opt/homebrew/bin:/usr/bin:/bin \
  "$REL/scripts/client-instance.sh" status --root <root>
```

Check which folder an instance runs from:
`lsof -a -d cwd -p "$(cat <root>/server.pid)"`.

## Start a new instance

```sh
# Managed
scripts/client-instance.sh create --root /path/to/instances/c001 --edition managed

# Managed plus: list ONLY features whose Beacon verdict on GRE-81 has passed
scripts/client-instance.sh create --root /path/to/instances/c002 \
  --edition managed-plus --passed-features enablePipelines

# Greatstone's own install (no edition values; never for a client)
scripts/client-instance.sh create --root /path/to/instances/pilot01 --edition internal
```

Managed and Managed plus pin `enableManagedSandboxOnly` off (GRE-160: with it
on and no sandbox provider, every run is refused). `internal` sets no
edition values.

Website screens (Site Studio, GRE-2346) are not an edition value and cannot be
passed with `--passed-features`. In both editions they are on only while a
valid signed entitlement document carries `enableWebsiteView`. With no hub key,
no document, an expired document (past grace) or a bad signature, the Website
menu is hidden, every Website API route answers 403 and the stored data stays.
A client install never gets Deep Dive, the Intelligence page, Greatstone's own
website features (shop and licences, client portal, Deep Dive portal, front
door, intelligence hub), Fleet, the fleet hub or the Releases page, whatever
the env values, hidden settings or signed document say. To give a client the
Website screens, see "Website key (Site Studio, GRE-2396)" below.

Graduated switches keep their client gate (Everest on GRE-1632, GRE-1633).
Greatstone's own install and self-hosted read them on, and a stored "off" is
ignored. Managed and Managed plus pin these off: Agent Chat, Built-in Agents,
Task Plan Decomposition, Summaries, Status Cards, Cases, External Objects,
Environments, Chat connectors and Memory connectors. Packaging v2 (GRE-1086)
marks them "Needs configuration" (Memory connectors: "Parked"), so a client gets
one only through `--passed-features` on Managed plus and, when the instance
has an entitlement document, that document. Beta skills and Simplified English
are preference switches a managed config cannot carry; a client install reads
them off by the Cloud default (released skills only; Simplified English is a
Greatstone house style). `verify` then checks only health,
the one company, the client log-in and closed sign-up.

Options: `--port` (default: first free from 3300), `--db-port` (default: first
free from 55400), `--company-name`, `--client-email`, the install limits,
the AI access settings and the hub key (`--entitlement-*`) below.
`create` also skips the ports in each sibling folder's `client-instance.json`
(stopped instances too), and refuses a `--port` or `--db-port` that a sibling claims.

### Install limits (GRE-141)

Every new instance gets install limits. They are settings of that instance,
kept in `<root>/client-instance.json` and given to the server as
`GSAM_INSTALL_LIMITS` at every start. They are spend and run caps, not prices.
`scripts/client-instance.sh --help` shows the defaults.

| Flag | Meaning |
| --- | --- |
| `--agent-budget-cents N` | Monthly budget of each new agent that has none (hard stop on). |
| `--agent-daily-runs N` | Runs a day for each new agent that names no cap. |
| `--max-concurrent-runs N` | Starting number of runs at the same time on the whole install. The owner can change it in Instance → General → "Max agents running at once"; a saved value there wins, with no restart. |

When an agent spends its budget, it is paused, its runs stop, and it says so
in a comment on each task it holds (`todo` or `in_progress`). The task keeps
its assignee. The board raises the budget on the Costs page (the agent then
starts again) or gives the task to another agent.

**Stop or hold (GRE-1365).** The instance setting `budgetHardStopMode` says
what happens to queued task work at the hard stop. `stop` (the default, when
the setting is absent) cancels it. `hold` keeps it: each task with queued work
or a stopped run is held, and so is a wake that comes in for it while the
scope is stopped. After an approved raise, each held task gets exactly one
wake. That wake goes through the normal run admission, so the RAM, disk and
run-cap guards still apply. After "keep paused" the work stays held. The Costs
overview shows how many tasks are held (`heldTaskCount`). A wake with no task
is cancelled in both modes. Only an instance admin can change the setting:

```sh
curl -X PATCH "$GSAM_API_URL/api/instance/settings/general" \
  -H "Content-Type: application/json" -d '{"budgetHardStopMode":"hold"}'
```

The budget and daily cap go on agents made after the start that uses them.
An agent's own budget, set by the board, stays. `verify` checks that every
agent has a monthly budget.

Show or change the limits of an instance (the next start uses them):

```sh
scripts/client-instance.sh limits --root <root>
scripts/client-instance.sh limits --root <root> --agent-budget-cents N
scripts/client-instance.sh stop --root <root> && scripts/client-instance.sh start --root <root>
```

An instance made before GRE-141 has no limits until `limits` sets them.

The memory and disk floors are not set by the script: new runs wait while free
memory is below 2048 MB or free disk (data dir and home volume) is below
20 GB (GRE-207). The OS memory-pressure level does not hold runs (GRE-198).
Change them in Instance → General → Run limits; 0 turns a floor off.

### Spending authority (GRE-1363)

The operator log-in sets, for the client's company, a **ceiling** and the
**named approvers**. They are settings of the instance, set in the app, not in
code. No value is built in: with no ceiling, budgets work as before.

```sh
# as the operator log-in (instance admin); ceilingCents null removes the ceiling
curl -X PUT <base>/api/companies/<companyId>/budgets/authority \
  -H 'Content-Type: application/json' \
  -d '{"ceilingCents": N, "approverUserIds": ["<operator user id>"], "reason": "<why>"}'
```

- **Ceiling.** The client (and every log-in that is not the operator) cannot
  set or raise any budget above it (403 `budget_above_operator_ceiling`), and
  cannot remove the company's monthly cap or turn off its hard stop
  (403 `budget_cap_operator_managed`). Lowering the ceiling cancels a dated
  raise above it.
- **Named approvers.** When the list is not empty, only those users and the
  operator can decide a budget override, or change the budget of a scope that
  is stopped at its cap (403 `budget_approver_required`). An empty list keeps
  the old rule: any board user.
- **Dated changes.** A budget change can carry `effectiveFrom` (and `reason`).
  The old cap stays until that time; the server applies the new one within
  15 seconds of it, with no restart.
- **Audit.** Each ceiling, policy, dated, override and AI route change writes
  one activity row with the actor, old value, new value, effective date and
  reason (`budget.authority_updated`, `budget.policy_upserted`,
  `budget.policy_change_scheduled`, `budget.policy_change_applied`,
  `budget.incident_resolved`, `ai_route.changed`).
- **AI route.** A client owner or admin asks with
  `POST /api/companies/<companyId>/ai-route-change-requests`
  (`{"route": "...", "reason": "..."}`). Only the operator can approve it; the
  route in `client-instance.json` still wins at the next start, so change both.

### AI access route and board approval (GRE-667)

The script sets both. There is no hand step after `create`.

| Flag | Meaning |
| --- | --- |
| `--ai-route R` | The AI access route of the install: `claude_api_key` (default; GRE-142 marks it as clearly allowed for unattended agents), `claude_subscription`, `codex_api_key` or `codex_subscription`. Kept in `<root>/client-instance.json` and written to the instance settings (`general.aiAccessRoute`) at every start. |
| `--board-approval on\|off` | Board approval for new agents in the company (`requireBoardApprovalForNewAgents`). Default `on`. Set once at create. |

Show or change the route (the next start writes it):

```sh
scripts/client-instance.sh ai-route --root <root>
scripts/client-instance.sh ai-route --root <root> --ai-route codex_api_key
scripts/client-instance.sh stop --root <root> && scripts/client-instance.sh start --root <root>
```

A change made in the app is put back at the next start: the route in
`client-instance.json` wins. An instance made before GRE-667 has no route
until `ai-route` sets it, and `verify` fails until then. If the board turns
board approval off in the app, `verify` fails; turn it on again in Company →
Settings.

`create` does, in order:

1. Checks the edition against this build (unknown or wrong-tier features stop it).
2. Writes the folder, then starts the server once **without** either
   edition value (the app refuses company creation while
   `GSAM_MANAGED_CONFIG` is set, and invites while `company.invites` is
   hidden) and makes: one operator log-in (instance admin, for Greatstone), one
   company (board approval for new agents on), one client log-in (board owner
   of that company, not instance admin).
3. Stops, closes sign-up (`auth.disableSignUp: true`), then starts with both
   edition values and writes the AI access route.
4. Runs every check (below) and writes the first backup.
5. Prints both log-ins **once** to the terminal. Give them to John. They are
   not stored anywhere else.

It stops with an error if any check fails; the instance stays up so you can look.

### Website key (Site Studio, GRE-2396)

The hub (Greatstone) signs an entitlement document with its private key. The
instance has only the hub's **public** key. The private key never goes to the
instance, the script, an issue or a log. A client edition shows the Website
screens only while a valid signed document grants `enableWebsiteView`
(GRE-2346). Details of the document: `doc/ENTITLEMENT-DOCUMENT.md`.

| Flag (on `create` or `entitlement`) | Meaning |
| --- | --- |
| `--entitlement-public-key K` | The hub Ed25519 public key: a PEM file, PEM text or the raw 32 bytes in base64url. A private key is refused. Passed as `GSAM_ENTITLEMENT_PUBLIC_KEY` at every start. |
| `--entitlement-file F` | The signed file the server reads. Must be inside the instance folder. Default `<root>/instances/default/entitlements/entitlement.json`. Passed as `GSAM_ENTITLEMENT_FILE`. |
| `--entitlement-client C` | The client code (not a name). A document for another client is refused. Passed as `GSAM_ENTITLEMENT_CLIENT`. |

All three are kept in `<root>/client-instance.json`. `internal` takes none of
them. With no hub key the instance runs as before and the Website screens are
off. With a hub key the document also governs the other signed features
(`doc/ENTITLEMENT-DOCUMENT.md`): a governed feature the document leaves out is
off. On Managed plus, put each passed feature that is governed (for example
`enablePipelines`) in every document, or `verify` fails and names it.

Sandbox only until John approves a real client on the issue.

**Set the hub key** (new or existing instance; the next start uses it):

```sh
scripts/client-instance.sh create --root <root> --edition managed \
  --entitlement-public-key /path/to/hub.pub.pem --entitlement-client c001
# or, on an existing instance:
scripts/client-instance.sh entitlement --root <root> --entitlement-public-key /path/to/hub.pub.pem --entitlement-client c001
scripts/client-instance.sh stop --root <root> && scripts/client-instance.sh start --root <root>
scripts/client-instance.sh entitlement --root <root>   # show
```

With the key and no file, the state is `floor` and the Website screens are off.

**Give the Website key.** The hub signs a document for the client code with
`"enableWebsiteView": true` in `features` (and every other feature the client
keeps). Put it in place:

```sh
CLIENT_INSTANCE_OPERATOR_PASSWORD=... scripts/client-instance.sh entitlement --root <root> --install /path/to/signed.json
CLIENT_INSTANCE_OPERATOR_PASSWORD=... scripts/client-instance.sh verify --root <root>
```

`--install` checks the signature against the hub key and the client code,
refuses a version that is not higher than the file in place, then writes the
file (mode 600). With the operator password set it asks the server to read it
at once ("Sync now") and prints the state; without it the server reads it
within a minute. No restart.

**Renew.** Before `validUntil`, the hub signs the same features with a higher
`version` and a later `validUntil`; install it the same way. After
`validUntil` the last document still applies for 14 days (`grace`; `verify`
says when grace ends), then the base floor applies and the Website screens go
off.

**Take the Website key back.** The hub signs a higher `version` without
`enableWebsiteView`; install it. The screens go off within a minute (at once
with the password), every Website API route answers 403, and the stored
website data stays. Deleting the file does **not** take the key back: the
server keeps the last good copy until grace ends. To remove the hub key
altogether (every signed feature off, data kept):

```sh
scripts/client-instance.sh entitlement --root <root> --off yes
scripts/client-instance.sh stop --root <root> && scripts/client-instance.sh start --root <root>
```

Prove it on a sandbox (throwaway hub key in the scratch folder; no key gives
403, the signed key 200, taken back 403 with the data kept, edition values
unchanged):

```sh
scripts/client-instance/entitlement.sandbox-test.sh <empty scratch dir>
```

### Add board, Exco and owner log-ins (GRE-1189)

`create` makes one client log-in, and invites stay hidden for clients. To add
the rest (about 35 for a Strategy Board client), write a list and run `users`
on the running instance:

```sh
# list.csv: keep it off the app, issues and pull requests; delete it when done
name,email,role
Ada Board,ada@example.test,board
"Kofi, Exco",kofi@example.test,exco
Ola Owner,ola@example.test,owner

scripts/client-instance.sh users --root <root> --file list.csv --dry-run   # what it would do
scripts/client-instance.sh users --root <root> --file list.csv
```

| role | company role | board right (GRE-1135) |
| --- | --- | --- |
| `board` | Viewer | `strategy:board_member`: reads the strategy, asks "Why?", makes board packs; cannot edit goals, run agents or change settings |
| `exco` (or `admin`) | Admin | acts on the board through the Admin role |
| `owner` | Owner | acts on the board through the Owner role; chooses the board and the chair |

- The whole list is checked first. With any bad row (no name, bad email,
  unknown role, an email listed twice) it prints each one and writes nothing.
- It makes a backup (`pre-users-*`) before the first change.
- Safe to run again: a log-in that is already as the list says is `unchanged`.
  A log-in with the membership but without a right gets the right (`added`).
- It never changes a role. A log-in that has another role, or a membership that
  is not active, is `REFUSED`; the exit code is then 1. Change that role in the
  app (owners do it in Company settings > Members).
- New log-ins get a random password, printed **once** to the terminal. Give
  them to John. The chair is chosen in the app by an owner.

## Start, stop, status

```sh
scripts/client-instance.sh start  --root <root>   # always with both edition values and the AI route
scripts/client-instance.sh stop   --root <root>   # server and its database
scripts/client-instance.sh status --root <root>
```

The same `--root` always gives the same edition, ports and data.

`status` also shows the newest backup and its age, the last restore-check,
the last off-host backup, the current release tag, and the last upgrade and restore. It prints a `WARNING` line when there is no
backup or the newest is older than 2 hours; the exit code stays 0. Run
`status` before and after each upgrade.

`status` also shows the lifecycle: active, paused or archived (see "Pause,
resume, archive, delete"). An archive past its retention end shows
`DUE FOR DELETION`.

## Check an instance

```sh
CLIENT_INSTANCE_OPERATOR_PASSWORD=... scripts/client-instance.sh verify --root <root>
```

It checks: health; every hidden setting is reported hidden; each section 5
"on" feature is on and each "off" feature is off; a change request to each
floored hidden setting returns 403; exactly one company; the AI access route
is the one in `client-instance.json`; board approval for new agents is on (or
off when created with `--board-approval off`); the client log-in
gets 403 on the release API (`instance.releases`, no Releases page on a client
edition); every agent has a monthly budget (when the instance has install
limits); the entitlement state (`disabled` with no hub key, else `active`,
`grace` or `floor`), that `enableWebsiteView` matches the signed key and that
the Website API answers 200 or 403 to match; new sign-ups are refused. A refused request
changes nothing. If one is accepted, the script puts the old value back and
fails.

`instance.environments`, `company.secrets`, `company.export` and
`company.invites` also return 403 since GRE-107. `verify` proves they are
hidden; it does not yet send a change request to each of them.

To run all the setup script unit tests at once (the same command as the CI
step "Client instance setup script tests" in `.github/workflows/fork-ci.yml`):

```sh
node cli/node_modules/tsx/dist/cli.mjs --test scripts/client-instance/*.test.ts
```

These files run under `tsx --test`, not vitest. `npx vitest run
scripts/client-instance` finds 0 tests; that does not mean there are none.
The `*.sandbox-test.sh` files start Postgres and stay manual.

## Billing account (GRE-1369)

Each instance has one billing account record: plan, modules, fees, AI
allowance, term, renewal, cancel state and invoice lines. The operator log-in
(instance admin) sets it. Every board user of the instance can read it; any
other write gets 403 `settings_operator_managed`. No price, allowance or end
policy is built in: every value comes from the signed order form.

```sh
# as the operator log-in; the whole record each time
curl -X PUT <base>/api/instance/billing-account -H 'Content-Type: application/json' -d '{
  "planKind": "modules",                 # or "all_inclusive"
  "planName": "<name on the order form>",
  "catalogueVersion": "packaging-v2-d2-2026-10-11",
  "currency": "GBP",
  "serviceFeeCents": N,                  # Foundation and service fee per term period
  "modules": [{"key": "crm", "feeCents": N}, {"key": "crm_write_back", "feeCents": N, "scope": "<agreed scope>"}],
  "allowanceMonthlyCents": N,            # AI allowance included in the fee, API-equivalent US cents (any account currency)
  "estimateMonthlyCents": N,             # optional: monthly AI usage estimated at sign-up
  "usageFxRate": 0.79,                   # optional: account-currency units per US dollar, prices extra usage (not needed for USD)
  "usageFxRateSetOn": "YYYY-MM-DD",      # optional: the day the rate is from (default: the day it changed)
  "termKind": "monthly",                 # or "annual"
  "termStartsOn": "YYYY-MM-DD",
  "autoRenew": true,
  "endAction": "pause",                  # or "archive" (John's policy); null until decided
  "reason": "<why>"
}'
# one invoice line; sending the same reference again corrects it
curl -X POST <base>/api/instance/billing-account/invoices -H 'Content-Type: application/json' \
  -d '{"reference": "<invoice no>", "periodStart": "YYYY-MM-DD", "periodEnd": "YYYY-MM-DD",
       "amountCents": N, "currency": "GBP", "status": "issued", "url": "https://<invoice link>", "issuedOn": "YYYY-MM-DD"}'
```

- **Modules** follow packaging v2 with John's D2 choices (11 Oct 2026):
  `board` is an add-on that needs `strategy`; `crm_write_back`,
  `crm_two_way_sync` and `crm_migration` each need `crm` and a `scope`;
  pipelines and cases are in `crm`; development environments are in
  `software_development` only. `feeCents: null` means included in the plan
  fee. An all-inclusive plan lists its modules: a module added later does not
  join it. The list is in `packages/shared/src/billing-account.ts`.
- **Invoices** keep a reference, period, amount, status and link. No card or
  bank data: any other field is refused.
- **Cancel.** A client owner or admin cancels with
  `POST /api/instance/billing-account/cancel` (`{"reason": "..."}`). The
  next renewal stops and access stays to the end of the paid period that holds
  that day. The day after, the status is `ended` and shows `endAction`; the
  operator then pauses or archives the instance on the host. Nothing is
  refunded automatically. A second cancel changes nothing.
- **Auto-renew off** (operator) stops renewal the same way, without a cancel.
- **Undo.** Only the operator lifts a cancel:
  `POST /api/instance/billing-account/resume-renewal` with a reason.
- Every change writes one activity row (`billing.account_updated`,
  `billing.invoice_recorded`, `billing.cancel_requested`,
  `billing.renewal_resumed`) with the old and new values.
- **Usage (GRE-1389, GRE-1395).** `GET /api/instance/billing-account` also
  returns `usage` for the instance's company in the current UTC month. The
  allowance is in API-equivalent US cents; usage measured against it is
  `consumedCents` = `usedCents` (recorded cost) + `apiEquivalentCents`
  (subscription-included runs at API price), so the percent is USD against
  USD for every account currency. API-equivalent usage uses the published
  per-model price that applies on each UTC usage day. Actual `costCents` is
  never changed by this price table. The month-end forecast projects each
  model's observed daily token rate onto each remaining UTC day and applies
  that day's price. When a future day has no published price, its cost is
  omitted and `forecastUnpriced` lists the model and day; the UI labels the
  result as a partial estimate.
- **Price provenance.** Cost ledger lines and API-equivalent model rows include
  `priceRows` with `effectiveFrom`, optional exclusive `effectiveUntil`, and
  `sourceUrl`. The monthly ledger CSV has matching date and source columns.
  Existing Anthropic and OpenAI rows use 1 January 1970 as a compatibility
  start, so earlier usage keeps its API-equivalent price. This is not a
  publication date; those legacy prices were checked on 28 September 2026.
- **What the client sees.** The response has `audience: "client"` for anyone
  but the operator: `usedPercent`, `forecastPercent`, the warn level, and
  `extraUsage` (usage past 100%) in the account currency. No allowance amount,
  no US amounts and no rate. The operator log-in gets `audience: "operator"`
  with all of them.
- **Extra usage.** Converted with `usageFxRate` (a USD account uses 1). With
  no rate on a non-USD account, `extraUsage.state` is `rate_missing` and no
  amount is shown: set the rate.
- **Warn level.** `warning` is true at `warnPercent` of the allowance: the
  company budget policy's warn level, else the budget default. The first
  crossing in a month makes one Inbox card and one `billing.usage_warning`
  activity row; more usage, or a crossing again after a raised allowance,
  makes no second one. The watch reports `budget-warn` (fail while warning),
  so the next fleet check-in carries it.

### Billing records outside the instance (GRE-1372)

The billing account and invoices live in the instance's own database, so
deleting the instance would delete them. Greatstone keeps them for the years
John set (D8, 11 Oct 2026: 6 years). `billing-export` copies them to a
billing archive on the host, outside every instance folder.

One config file on the host holds the two settings. Nothing in the code
holds a retention period; with no `BILLING_RETENTION_YEARS` the commands stop
with `billing retention not set`.

```sh
# /etc/gsam/billing.env (one per host)
BILLING_ARCHIVE_DIR=/srv/gsam-billing        # absolute; never inside an instance folder
BILLING_RETENTION_YEARS=6                    # D8

scripts/client-instance.sh billing-export --root <dir> --billing-config /etc/gsam/billing.env
scripts/client-instance.sh billing-archive --billing-config /etc/gsam/billing.env
```

- **billing-export** reads the two tables (read only; a stopped instance's
  database is started on its own and stopped again) and writes one file,
  `<code>-billing-<hash>.json`, readable by its owner only. It holds the rows,
  the export day and `retentionEndsOn` (export day + the set years). It
  writes a temp file, renames it, then reads it back and checks the row
  counts. Running it again with the same rows changes nothing (a later day
  only moves the retention end forward). New rows give a new file; the old
  one stays.
- **billing-archive** lists every export with its retention end. Past that
  day it says `DUE FOR REVIEW`. Nothing deletes an export on a timer: removal
  is a manual step with an approval reference.
- **delete** (GRE-1367) runs the export as its first step when the instance
  holds any billing record, so it then needs `--billing-config`. If the
  export fails or does not read back, `delete` stops and removes nothing.
  The retention end is the deletion day + the set years. The deletion record
  names the export file.

Sandbox test: `scripts/client-instance/billing.sandbox-test.sh <empty scratch dir>`.
It checks billing-export (same rows, a second run changes nothing, a stopped
instance gives the same file), billing-archive (lists, removes nothing) and the
AT-4.10 `delete` refusals (no billing config, no retention years, a failed
export), then a `delete` that exports and names the export.

## Copy a drafted plan to the client (GRE-1190)

The strategy plan is drafted in the practice (workshop) instance. This step
copies it to the client's instance. Both instances must be running. Add the
client's users first (F11), so that owners can be matched.

```sh
scripts/client-instance.sh plan-copy --from <practice root> --to <client root>              # report only
scripts/client-instance.sh plan-copy --from <practice root> --to <client root> --apply on   # copy
```

- What moves: every goal with a strategy kind (vision, value, CSF, pillar,
  objective, KPI, initiative) with its plan fields: KPI target, baseline,
  direction and thresholds, due dates, done-when, initiative budget, benchmark
  note. Nothing else moves: no plain goals, issues, comments, check-ins, KPI
  readings, agents, secrets or research-pack links.
- Owners: a person owner is matched by email to an active member of the client
  company. An owner with no match, and every agent owner, is listed; the goal
  moves without that owner. Add the user, then run again.
- `--apply on` backs up the client instance first (`pre-plan-copy-*`), then
  writes the whole plan in one transaction.
- Run it again after a workshop change: each goal keeps its id, so a re-run
  updates the copied goals and makes no duplicates. It never deletes a goal in
  the client instance, and it does not clear an owner set there.
- The practice instance needs `--from-company <id>` when it has more than one
  company. The client instance must have exactly one company.
- Owner emails are printed to the terminal only. Do not paste them into issues.

The company export/import is not used: it does not carry goals, and a client
edition refuses import.

## Back up

```sh
scripts/client-instance.sh backup --root <root>    # the instance must be running
```

The file goes to `<root>/instances/default/data/backups/`. The script fails if
the file lands anywhere else. Scheduled backups go to the same folder.

### Prove a backup restores (GRE-616)

```sh
scripts/client-instance.sh restore-check --root <root> [backup file]   # newest backup if none named
```

It restores the backup into a throwaway database under `$TMPDIR` on a free
port, applies this release's migrations, counts companies, users and issues,
then deletes the throwaway database. It prints one line, for example
`restore-check OK: <file>, 1 company, 2 users, 0 issues`, or
`restore-check FAILED: <file>: <reason>` with exit code 1. It reads only the
backup file: the instance's database, ports and process are not touched, and
it can run while the instance runs. The result is kept as `lastRestoreCheck`
in `client-instance.json`; `status` shows it and prints a `WARNING` when there
is no check, the last one failed, or it is older than 7 days. Run it at least
once a week. Sandbox test: `scripts/client-instance/restore-check.sandbox-test.sh <empty dir>`.

### Off-host backups (GRE-666)

Every night the host copies `client-instance.json` and the backups folder to
an encrypted [restic](https://restic.net) repository off the host (the
Storage Box in "Client hosting options" on GRE-664). One instance code has
its own repository, its own key and its own target account, so one client's
host cannot read another client's copies.

The config is one file per code, mode 600, outside `<root>`. It names the
repository and the key file; it never holds the key:

```sh
# /etc/gsam/offsite/c001.env  (chmod 600)
RESTIC_REPOSITORY=sftp:<sub-account for c001>@<storage box>:/home/c001
RESTIC_PASSWORD_FILE=/etc/gsam/offsite/c001.key   # chmod 600
```

The repository must end in `/<code>`, and the code is the `<root>` folder
name; the script refuses anything else. A local folder (`/srv/offsite/c001`)
works the same way for tests. Give the sub-account an SSH key in the host's
`~/.ssh/config`, never a password.

```sh
scripts/client-instance.sh offsite-init   --root <root> --offsite-config <file>   # once
scripts/client-instance.sh offsite-backup --root <root> --offsite-config <file>   # every night
```

`offsite-init` makes the repository; run twice, it changes nothing. Keep a
copy of the key file somewhere other than the host (John's password
manager): without it the copies cannot be read. `offsite-backup` takes one
snapshot, then keeps 30 daily and 12 weekly ones and deletes the rest. It
prints `offsite-backup OK: snapshot <id>, <n> files` or
`offsite-backup FAILED: <reason>` with exit code 1, and keeps the result as
`lastOffsiteBackup` in `client-instance.json`. `status` prints a `WARNING`
when there is none, the last one failed, or it is older than 26 hours. Add
`--restic <path>` when `restic` is not on the `PATH`.

**Prove the off-host copy restores.** Once a month, on a sandbox machine (not
the client's host), with the same config file:

```sh
scripts/client-instance.sh offsite-check --code c001 --offsite-config <file> --sandbox <empty dir>
```

It restores the newest snapshot of that code into the sandbox, runs
`restore-check` on that copy, then deletes the copy (it holds client data).
It prints `offsite-check OK: c001, snapshot <id> of <time>: restore-check OK: ...`
or `offsite-check FAILED: ...` with exit code 1. Put the line on the
instance's issue.

### Host watch (GRE-666)

Every 5 minutes the host runs one pass of the watch:

```sh
scripts/client-instance.sh watch --root <root> --watch-config <file>
```

It checks: the app runs and health is `ok`; the newest backup is under 2 h
old; the last restore-check passed and is under 7 days old; the last
off-host backup passed and is under 26 h old; free disk is at least 20 GB and
free memory at least 2048 MB (the floors below which the app holds runs,
GRE-207); and AI access, read through the operator log-in (GRE-15): each AI
connection is `connected`, no token expires in under 7 days, and no run was
refused by the AI provider in the last hour. The run check also covers a
client's personal AI log-in, which the operator cannot list.
With `WATCH_PUBLIC_URL` set, `public-url` also fails when the TLS
certificate expires in under 14 days (GRE-7010). Caddy renews at 30 days left,
so this means renewal failed: read `journalctl -u caddy`, check that DNS still
points at the host and port 80 is open, then `systemctl reload caddy`.

It prints one `PASS` or `FAIL` line per check, keeps them in
`<root>/watch-state.json` (the same signals the health check-in, GRE-144,
will send), and exits 1 when any check fails. Then:

- **Dead-man check.** It pings `WATCH_PING_URL` (a healthchecks.io check, one
  per instance code, period 5 min, grace 10 min) when all pass, and
  `<url>/fail` with the report when not. healthchecks.io mails its alert
  address when a `/fail` arrives or the pings stop (the host or the timer is
  down).
- **Mail.** With `WATCH_ALERT_EMAIL` and `WATCH_MAIL_COMMAND` (any command
  that reads a mail with `To:` and `Subject:` lines on stdin, for example
  `/usr/sbin/sendmail -t`), it mails that address when the set of failing
  checks changes, again every 24 h while it stays failing, and once when all
  pass again. A mail that fails to send is tried again at the next pass.

The alert address is the Greatstone person on call; until the support rota
exists (GRE-665) that is John. The config file, mode 600, outside `<root>`:

```sh
# /etc/gsam/watch/c001.env  (chmod 600)
WATCH_OPERATOR_PASSWORD=<operator log-in password from create>
WATCH_PING_URL=https://hc-ping.com/<check uuid>
# Hosted only: probe /api/health through DNS, Caddy and TLS.
WATCH_PUBLIC_URL=https://<hostname>
# WATCH_ALERT_EMAIL=<on-call address>
# WATCH_MAIL_COMMAND=/usr/sbin/sendmail -t
```

It needs the ping URL, or the mail pair, or both: a watch that tells no one
is refused. **On a hosted server, use the ping URL alone** and let
healthchecks.io send the mail to the alert address. The host has no mail
server, and Hetzner blocks outgoing port 25 on new accounts, so `sendmail`
would fail at every pass. Set the mail pair only with a working SMTP relay.
On the first server, prove that a person gets the alert: stop the app once
and check that the mail arrives (readiness plan on GRE-664, gap G-e).

**On a hosted server** (`doc/CLIENT-HOSTING.md`), timers run all three
through `instance-ctl.sh`, from the release folder the instance last started
from. The config files are `/etc/gsam/offsite/<code>.env` and
`/etc/gsam/watch/<code>.env` (owner `gsam`, mode 600), the key file next to
the off-host one. The units are in `scripts/client-instance/host/`.
`setup-host.sh` installs them and makes the two config folders; run the
`install` lines below again only after an upgrade changes the units.

| Timer | Runs | When |
| --- | --- | --- |
| `gsam-watch@<code>.timer` | `watch` | every 5 minutes |
| `gsam-offsite@<code>.timer` | `offsite-backup` | every night, 02:30 to 03:00 |
| `gsam-restore-check@<code>.timer` | `restore-check` | every Sunday, 03:30 to 04:00 |

```sh
install -m 0644 "$REL"/scripts/client-instance/host/gsam-{watch,offsite,restore-check}@.{service,timer} /etc/systemd/system/
install -m 0755 "$REL"/scripts/client-instance/host/instance-ctl.sh /usr/local/lib/gsam/
systemctl daemon-reload
systemctl enable --now gsam-watch@<code>.timer gsam-offsite@<code>.timer gsam-restore-check@<code>.timer
```

Run `offsite-init` once by hand (as `gsam`) before the first night.

Sandbox test of off-host backups and the watch (a local repository, a stand-in
dead-man endpoint and mail command, a refused AI run, a wrong operator
password, the app down, and recovery):

```sh
RESTIC=/path/to/restic scripts/client-instance/offsite-watch.sandbox-test.sh <empty scratch dir>
node cli/node_modules/tsx/dist/cli.mjs --test scripts/client-instance/offsite.test.ts scripts/client-instance/watch.test.ts
```

## Report to the Greatstone hub (GRE-1082)

A client instance can report to a Greatstone hub: a GS Agentic Manager that
oversees all client instances. The channel is in the app. Each message is
signed with the instance's own key; the network (Tailscale or other) is not
chosen yet and is never the only lock. The hub cannot send commands.

**On the hub.** Start the hub with `GSAM_FLEET_HUB=true`. Without it, every
fleet route answers 404 (a client instance is never a hub). An instance
admin of the hub makes a one-time code for an instance code:

```sh
curl -X POST <hub>/api/fleet/instances -d '{"code":"c001"}'   # as a hub instance admin
```

The answer holds `registrationCode`, shown once and good for 24 h. The hub
keeps only its hash. Give it to the person who runs `create`; never put it
in an issue or a log.

**On the client host.** Register at create, or later:

```sh
CLIENT_INSTANCE_FLEET_CODE=<code> scripts/client-instance.sh create --root <root> --edition managed --fleet-hub https://<hub>
CLIENT_INSTANCE_FLEET_CODE=<code> scripts/client-instance.sh fleet-register --root <root> --fleet-hub https://<hub>
```

The instance makes its own Ed25519 key pair in `<root>/fleet/key.json` (mode
600) and sends only the public key. The hub URL must be https (http only on
loopback, for sandbox tests). The key is not in the backups: after a restore
on a new host, revoke and register again.

**Check-in.** Each `watch` pass (every 5 minutes) sends one signed check-in
when the instance is registered. `fleet-check-in --root <root> --watch-config
<file>` sends one now. A failed check-in prints a `WARNING` and does not
change the watch exit code; `status` shows the last one. The check-in has a
fixed schema (`packages/shared/src/fleet.ts`): edition; health (app up,
backup age, last restore-check and off-host backup); version (release tag,
app version, last upgrade); usage totals over the whole instance (companies,
active agents, runs in 24 h, failed runs in 24 h, spend and budget this month,
storage bytes); and
one alert per watch check as key and pass/fail only; lifecycle (`active`,
`paused` or `archived`, from `lifecycle` in `client-instance.json`, absent
means active); and connection health as four counts over the whole instance
(AI log-ins healthy / needs attention, tool connections active / disabled),
or null when the app is down. Per-company signals fold
into one key for the whole instance (it fails when any company fails), so no
company id leaves the host; the hub refuses a key with a `:` suffix. The
signal detail text stays on the host. Runs in 24 h are counted page by page,
so the count is not capped at 1000. Failed runs are those that ended
`failed`, `timed_out` or `interrupted` (the failure-rate rule). No names, emails, titles or client records. A new field needs a
code change and review; the hub refuses any field it does not know.

**Revoke.** From the hub: `POST <hub>/api/fleet/instances/<id>/revoke`. From
the client host: `fleet-revoke --root <root>` (signed; then the key is
deleted). After a hub revoke the next check-in fails with "the hub revoked
this instance"; run `fleet-revoke --root <root> --local-only yes` to delete
the old key, ask the hub for a new code
(`POST <hub>/api/fleet/instances/<id>/registration-code`), and register again.

The hub refuses a bad signature, a revoked key, a message older than 5
minutes, and any message it has seen (each carries a growing `seq`). One
instance's key cannot write as another. The only thing an instance reads
back is the state of its own support tickets (below). Read check-ins on the hub (instance admins only):
`GET <hub>/api/fleet/instances` and `GET <hub>/api/fleet/instances/<id>/check-ins`.
The hub keeps 7 days of check-ins.

Each instance in the hub list has a `state`. A paused or archived instance
shows `paused` or `archived`, never `stale` or `down`, also when it sends
nothing more. An active one shows `ok`, `stale` after
`GSAM_FLEET_STALE_AFTER_MINUTES` (default 15) with no check-in, and `down`
after `GSAM_FLEET_DOWN_AFTER_MINUTES` (default 60) or when its last check-in
said the app was down. Set both on the hub. The hub still takes the v1
check-in from an instance that is not yet upgraded; it keeps the last
lifecycle it knows.

**Support tickets ("Get help", GRE-1084).** A board member of the client
opens a ticket in their instance: `POST /api/companies/<id>/client-support/tickets`
with `kind` (`support`, `quality-review` or `upgrade`), `title`, `summary`,
`priority` and, if they want, `linkedIssueId` (one of their own issues; it
never leaves the instance). They may add up to 5 files to a ticket (PNG,
JPEG, GIF, WebP, PDF, text or CSV; 5 MB each). Only those files go to the hub.
Agents cannot open tickets.

- Support is platform support only. A quality review is its own kind, apart
  from platform faults, and not part of running the client's business.
- An upgrade request opens a ticket and nothing more. It does not approve a
  purchase or any spend; a person at Greatstone agrees it with the client.
  Quality reviews and upgrade requests are always P3.

Each `watch` pass, after the check-in, carries tickets both ways.
`fleet-support-sync --root <root> --watch-config <file>` does one pass now:
it signs in to the app as the operator, sends new and edited tickets in one
signed message, sends each picked file in its own signed message (with its
SHA-256), and writes the hub's answer back. `status` shows the last pass.

On the hub, link the instance to its support queue once (instance admin):

```sh
curl -X PUT <hub>/api/fleet/instances/<id>/support-queue -d '{"supportQueueId":"<queue id>"}'
```

Until then the hub refuses the tickets with `support_not_set_up`; they stay
`queued` in the client instance and go on a later pass. A new ticket lands in
the queue like any support ticket (client code, triage owner, first-response
clock, P1 alert). From the client, the hub gets only the words the client
typed (title, summary and edits), the ticket kind and the asked priority, and
the files the client picked (with name, type, size and hash). The hub adds its
own support data: category, status, SLA times, owner, our replies, and the
link and sync records that tie the ticket to the instance. Linked issues, run
logs and records stay in the client instance; the sync message has no field
for them. A client edit adds a comment on our ticket and keeps the kind in
the title; priority and category stay with our triage. An `upgrade` or
`quality-review` ticket stays P3: triage refuses P1 or P2 for it.

To answer the client, the ticket owner or a board user posts
`POST <hub>/api/issues/<issue id>/support-ticket/client-reply` with `{"body":"..."}`.
The first reply stops the first-response clock. Internal issue comments never
go to the client. The next pass brings back the status (`open`,
`in_progress`, `resolved`, `closed`), SLA times, owner and replies. Every step
is in the activity log on both sides (`client_support.*` on the client,
`fleet_support.*` on the hub).

Tests:

```sh
node cli/node_modules/tsx/dist/cli.mjs --test scripts/client-instance/fleet.test.ts
(cd server && npx vitest run src/__tests__/fleet-routes.test.ts src/__tests__/fleet-support-bridge.test.ts)
```

### GSAM for Mac: licence keys (P1)

A customer's own Mac (the GSAM app, `packaging/macos`) joins the hub with a
licence key instead of a registration code. The hub needs
`GSAM_ENTITLEMENT_SIGN_PRIVATE_KEY` (see `doc/ENTITLEMENT-DOCUMENT.md`).

**Make a licence** (hub instance admin):

```sh
curl -X POST <hub>/api/fleet/licences \
  -d '{"features":{"enablePipelines":true},"limits":{"maxUsers":5},"validUntil":"2026-12-31T00:00:00Z","reason":"Monthly plan"}'
```

Optional: `code` (the hub makes `mac-<8 hex>` when left out) and `grace`
(days, default 0). The answer holds `licenceKey` (`gsamlk_...`), shown once,
one use, good for 30 days. The hub keeps only its hash, a new pending
instance and the first signed document (version 1, `grace: 0`).

**Activation.** The app sends the key, a new public key and a proof signed
with it to the public `POST /api/fleet/spoke/activate` (10 tries per address
every 10 minutes). The hub answers once with the instance id and code, its
entitlement public key (the app pins it), the first document, and a
Greatstone operator log-in: `operator+<code>@greatstone.invalid` with a random
password. The hub keeps the password encrypted with its local secrets store
(`local_encrypted`) and never logs it. A used, expired or unknown key gets
`fleet_bad_registration_code`. If the answer is lost on the way, the key is
spent: make a new licence.

**Operator log-in.** `GET <hub>/api/fleet/instances/<id>/operator-login`
(hub instance admin) returns it for remote help. The Mac makes this log-in as
an instance admin only after the owner has made theirs, because a bootstrap
invite only makes the first admin.

**New document.** `PUT <hub>/api/fleet/instances/<id>/entitlement` with the
same fields signs the next version. Each check-in answer carries the newest
document; the Mac checks it with the pinned key and applies it at once.

**Check-in from the Mac.** The GSAM server itself sends it every 5 minutes
(no watch script on a Mac): the same schema, with no restore check, no
off-site backup, no alerts, no connection counts and storage bytes 0.

Tests:

```sh
(cd server && npx vitest run src/__tests__/fleet-licences.test.ts src/__tests__/fleet-routes.test.ts)
```

### GSAM for Mac: admin controls, orders and remote access (P2)

All of this is on the hub's Fleet page (Settings, Fleet), for hub instance
admins. Every action below goes into the hub activity log of each company on
the hub, with who did it and why: `fleet.licence.created`,
`fleet.entitlement.issued`, `fleet.order.created`, `fleet.order.result` and
`fleet.operator_login.read`. No password or key is ever written there.

**See every install.** Each row shows the code, the state (OK, Stale, Down,
Paused, Stopped, Waiting, Not registered, Revoked), the version, the last
check-in, the usage totals, and a Subscription column read from the newest
signed document: paid until (or Ended), the features, the limits and the
document version.

**New licence.** The New licence button makes a licence key
(`POST /api/fleet/licences`) with the features, the limits (users, agents)
and the paid-until date you pick. The key is shown once, with a copy button.

**Change features, limits or paid-until.** Manage, then "Features, limits and
paid until", signs the next document (`PUT /api/fleet/instances/<id>/entitlement`).
The install applies it at its next check-in.

**Orders.** Manage, then Orders: Pause, Resume, Update now and Stop service,
each with a required reason. Stop asks for a second click.

| Order | What the install does |
|---|---|
| `pause` | No new agent run starts. GSAM works as usual with a banner: "Paused by Greatstone". |
| `stop` | No new agent run starts, and GSAM shows a full page: "Service stopped by Greatstone", a contact link and an export link. Nothing is deleted; the export page stays open. |
| `resume` | Lifts a pause or a stop. |
| `update` | Starts the install's updater LaunchAgent (`<label>.update`) now instead of at 03:30. |

`POST /api/fleet/instances/<id>/orders` with `{"kind": "pause", "reason": "..."}`.
The hub signs the order with its entitlement key, as a compact JWS
(`gsam-fleet-order+jwt`, audience `gsam-fleet-order/v1`) holding the instance
id and code, the kind, a `seq` one above the instance's last order, and an
expiry 24 hours on. The reason and who sent it stay on the hub. Each check-in
answer carries every order the install has not reported on and that has not
expired, oldest first (`orders` in the answer; an install from before P2
ignores it). The install:

- checks each order against the hub key it pinned at activation, its own id
  and code, and the expiry; a badly signed order, or one for another install,
  is dropped and logged on the install;
- obeys each `seq` once, in order, and keeps the last one in
  `fleet/orders.json`. An order at or below it is never obeyed again: its
  first result is reported again;
- refuses an expired order (`refused`, `expired`);
- reports each result (`done`, `failed` or `refused`, with a code from a
  closed list) in its next check-in. The hub records the first report of each
  `seq` and stops sending that order.

Orders run in seconds on the install, so an order is obeyed within one
check-in (5 minutes) and its result shows on the Fleet page within the next.
Agent runs already going when a pause or stop arrives finish; no new one
starts (heartbeat scheduling suppression, reason `service_hold`).

**Check-in v3.** The Mac sends `gsam-fleet-check-in/v3`: v2 plus `orders`
(the results above), the `stopped` lifecycle, and `remote.tailnetName` (its
tailnet machine name, or null). The schema stays closed: no free text. The
hub still takes v1 and v2, and host-script instances keep sending v2.

**Subscription ended.** Customer documents carry `grace: 0`, so when
`validUntil` passes with no newer document the base floor applies. On a Mac
install that also holds agent runs and shows the full page "Your GSAM
subscription has ended" with a renew link (`GSAM_RENEW_URL` on the install,
default `https://greatstoneint.com`) and the export link. A newer document
lifts it within 5 minutes.

**Open remotely.** Manage, then Remote access:

- "Show operator log-in" shows the install's Greatstone operator log-in
  (`GET /api/fleet/instances/<id>/operator-login`) with copy buttons. Each
  read is logged.
- "Open remotely" opens `http://<tailnet name>:3100` when the install has
  reported a tailnet name.

#### Remote network reach: Tailscale

The hub hands each new install a Tailscale auth key in its activation answer,
when it has one. Set one of these in the hub's environment file:

| Variable | Meaning |
|---|---|
| `GSAM_FLEET_TAILSCALE_OAUTH_CLIENT_ID`, `GSAM_FLEET_TAILSCALE_OAUTH_CLIENT_SECRET` | Preferred. A Tailscale OAuth client with the "Auth Keys: write" scope and the tag `tag:gsam-customer`. The hub mints a one-use, pre-approved key per install, good for one hour. |
| `GSAM_FLEET_TAILSCALE_AUTH_KEY` | A pre-made auth key tagged `tag:gsam-customer` (reusable, pre-approved). Simpler; anyone who gets it can add a machine as `tag:gsam-customer` until it expires. |

With neither set, activation sends no key and the install skips remote network
access quietly. A failure to mint a key is logged on the hub and the install
goes without.

On the Mac, the app's `tailscale` step (`packaging/macos/src/gsam.sh`):

1. Builds `tailscale` and `tailscaled` from source at a pinned release
   (`TS_VERSION`), with Go downloaded from go.dev and checked against pinned
   SHA-256 sums (`GO_SHA256_*`); Go checks every module against its checksum
   database (sum.golang.org). The Go toolchain and caches (about 1 GB) are
   deleted after the build. Homebrew is not used.
2. Runs `tailscaled --tun=userspace-networking` as the Mac user from a
   LaunchAgent (`<label>.tailscale`), with its state in
   `~/Library/Application Support/GSAM/runtime/tailscale`. No system
   extension, no sudo, and the Mac's own network is not changed.
3. Joins with `tailscale up --auth-key=file:<path> --hostname=gsam-<code>
   --advertise-tags=tag:gsam-customer --accept-dns=false`, then deletes the key.
4. Serves GSAM to the tailnet: `tailscale serve --bg --tcp=3100 tcp://127.0.0.1:<port>`.
5. Writes its tailnet name to `fleet/tailnet.json` (sent in every check-in) and
   adds it to GSAM's `server.allowedHostnames`, so log-ins over the tailnet work.

The app treats this step as optional: if it fails, setup carries on and the
reason is in the setup log. Test the command lines without an account:
`GSAM_TAILSCALE_DRY_RUN=1 bash src/gsam.sh tailscale` prints them.

**Tailnet policy John must add** (admin console, Access controls). Replace the
default "allow all" rule: with it, a customer Mac could reach every machine on
the tailnet.

```jsonc
{
  "groups": {
    "group:greatstone-admins": ["john@example.com"] // the Greatstone admins who give remote help
  },
  "tagOwners": {
    "tag:gsam-customer": ["autogroup:admin"]
  },
  "grants": [
    // Only Greatstone admins reach customer installs, and only GSAM's port.
    { "src": ["group:greatstone-admins"], "dst": ["tag:gsam-customer"], "ip": ["tcp:3100"] }
    // Keep your own rules for your own machines here. Never use "*" as a source:
    // it includes tag:gsam-customer. No rule may have tag:gsam-customer as a source,
    // so a customer Mac reaches nothing.
  ]
}
```

Also in the admin console: turn on MagicDNS (the Fleet page opens the
install by its name) and turn key expiry off for `tag:gsam-customer` machines
(tagged machines have no key expiry by default).

Tests:

```sh
(cd server && npx vitest run src/__tests__/fleet-orders.test.ts src/__tests__/fleet-licences.test.ts src/__tests__/fleet-routes.test.ts)
(cd ui && npx vitest run src/pages/Fleet.test.tsx src/components/CloudAccessGate.test.tsx)
```

### GSAM for Mac: payments and modules (P3)

Customers pay on the Greatstone website with Stripe, monthly or annually, for
the modules they pick. Stripe then drives each install's signed document. The
service stops at the end of the paid period: every document Stripe causes
carries `grace: 0`, so the day after `validUntil` the install shows "Your
GSAM subscription has ended" (P2). Data stays on the Mac and can be exported.

**Hub settings** (the hub's environment file, never the repository):

| Variable | Meaning |
|---|---|
| `GSAM_FLEET_HUB=true` | Turns on every fleet route, these included. |
| `GSAM_ENTITLEMENT_SIGN_PRIVATE_KEY` | Signs licences and documents (P1). Without it billing events answer 503. |
| `GSAM_STRIPE_SECRET_KEY` | Stripe secret key (`sk_test_...` until John says live). Mirrors the catalogue and reads subscriptions. Unset: the catalogue is kept on the hub only ("Not in Stripe yet") and checkout and invoice events answer 503 so the sender tries again. |
| `GSAM_BILLING_EVENTS_SECRET` | Shared secret for `POST /api/fleet/billing/events`. Unset: the route answers 503. Make one: `node -e 'process.stdout.write(require("crypto").randomBytes(32).toString("hex"))'`. The website keeps the same value. |

**The catalogue** (Settings, Fleet, Catalogue; hub instance admins):

| Kind | What it holds |
|---|---|
| Module | A set of governed features (`ENTITLEMENT_FEATURE_KEYS`) and limits (`maxUsers`, `maxAgents`). |
| Package | A set of modules at its own price. Its own limits replace the modules' limits. |
| Deal | A package for one Stripe customer only (`cus_...`): an exclusive price or bundle. A deal bought by any other customer grants nothing. |

Each item has a monthly and an annual price in minor units (pence), and a
currency (default `gbp`). Every save mirrors it to Stripe: one Product
(metadata `gsam_item_id`, `gsam_kind`, `gsam_customer`) and one recurring
Price per interval. Stripe prices cannot change, so a new amount archives the
old Stripe price and makes a new one. The hub keeps every old price, so a
subscription still on it keeps mapping to its item. Archive (not delete) stops
new sales; customers who bought the item keep its features. If Stripe refuses
a save, the item is still saved on the hub (502); save again to retry.

Routes: `GET`, `POST /api/fleet/catalogue`, `PUT`, `DELETE /api/fleet/catalogue/<id>`.
The website (P4) lists what to sell from Stripe Products by their metadata,
and offers a deal only to the customer in `gsam_customer`.

**Stripe events.** The website receives Stripe's webhook, checks it with its
own Stripe webhook secret, and forwards the event JSON unchanged,
server to server, to `POST <hub>/api/fleet/billing/events` with the header
`Stripe-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">`
keyed with `GSAM_BILLING_EVENTS_SECRET`. That is Stripe's own signature
format, so a Stripe webhook endpoint can also point straight at the hub with
its signing secret as `GSAM_BILLING_EVENTS_SECRET`; the website route is the
one used, because only it can show the licence key to the customer. A bad
signature, or one more than 5 minutes old or ahead, gets 401
`fleet_billing_bad_signature`. Each event id is handled once: a repeat answers
`{"outcome": "duplicate"}` and changes nothing.

| Event | What the hub does |
|---|---|
| `checkout.session.completed` (paid), `checkout.session.async_payment_succeeded` | Reads the subscription from Stripe. A new customer gets a new install with a licence key, returned once in the answer as `licenceKey` (the website shows it; a repeat of the event does not return it again). A customer already linked to an install re-signs that install's document instead. Paid until the subscription's period end. |
| `invoice.paid` (each renewal) | Re-signs with `validUntil` at the end of the period the invoice paid for. Paid-until only moves forward. |
| `customer.subscription.updated` (module change, cancel at period end) | Re-signs with the features and limits of the subscription's prices. Paid-until does not move: only a paid invoice extends it. A change older than the last one applied is ignored. |
| `customer.subscription.deleted` | Re-signs with the same paid-until: no renewal, the service stops at period end. |
| `invoice.payment_failed` | Re-signs with the same paid-until and features: no extension. |
| Anything else | Recorded and ignored. |

Features add up across a subscription's prices; a limit takes the highest
value. A price the hub does not know grants nothing (the document's reason
says so). Each re-signed document reaches the install with its next
check-in, within 5 minutes, and each processed event is in the hub activity
log as `fleet.billing.event`. Stripe errors answer 502 and missing settings
503, with nothing recorded, so the website (or Stripe) sends the event again.

**One customer, one install, one subscription.** The hub links a Stripe
customer to one install and follows one subscription: the one from the last
checkout. Events for any other subscription of that customer change nothing.
Module changes go through the Stripe customer portal (P4) as changes to that
subscription, not as a second subscription.

**Link by hand.** For a licence made before payments: Manage, Stripe customer,
`cus_...` (`PUT /api/fleet/instances/<id>/billing`). That customer's next
checkout then drives the existing install, with no new licence key. The Fleet
page shows what Stripe last said in the Subscription column (for example
"Stripe: past due", "cancels at period end").

Tests:

```sh
(cd server && npx vitest run src/__tests__/fleet-billing.test.ts)
(cd ui && npx vitest run src/pages/Fleet.test.tsx)
```

## Agree the update time with the client

Clients run only `stable-*` tags (`stable-YYYY-MM-DD.N`), made by John with
"Promote to Stable" on the Releases page. Until the first client, and until
the in-app slot picker (GRE-131) exists, Greatstone agrees each update time
with the client directly:

1. When John promotes a new `stable-*` tag, Greatstone tells the client
   "Version X is ready" with the client notes (the tag message) and offers
   one or two slots outside the client's working hours.
2. The client picks a slot. Record the instance code, the tag and the slot on
   the issue. No client name.
3. Tell the client the instance is down for a few minutes in that slot.
4. In the slot, Bedrock runs `upgrade` (below), then says on the issue which
   instance moved and to which tag.

## Upgrade (after John promotes a Stable release)

One instance at a time, in the agreed slot, with John's go-ahead on the issue
for a real client instance:

```sh
scripts/client-instance.sh upgrade <root> <stable tag> \
  [--repo <dev-checkout>] [--releases <dir>]
```

Run it with a clean environment (see "Where the code runs"). It refuses any
tag that is not a `stable-*` tag, or a tag that is not in `--repo` (default:
the `origin` of the folder the script runs from). `--releases` defaults to
`releases/` next to the instance folder. It does, in order, and stops with a
clear error at the first failure:

1. Makes the release folder `<releases>/<tag>` (clone, `pnpm install
   --frozen-lockfile`, plugin SDK build), or reuses it if it is a clean
   checkout of that tag. This is before the backup, so the instance keeps
   running while it installs.
2. `backup` (file `pre-upgrade-*` in the instance's own backups folder). It
   writes the old and new release and the backup file to `lastUpgrade` in
   `client-instance.json`.
3. `stop`.
4. `start` with the script from the new release folder (migrations apply at
   start). The instance is down only between stop and start.
5. Health check: health is `ok`, mode is `authenticated`, and the server
   process runs from the new release folder.

When a step after the backup fails, it prints the `restore` command to move
back. After it passes, run `verify`. `verify` writes `lastVerify` to
`client-instance.json`; `status` shows `edition check: passed on <tag>` or
warns `NOT VERIFIED since upgrade/restore to <tag>` until a `verify` after the
move passes (GRE-783).

Release folders are never removed by a script. To see which ones are still in
use (GRE-833), run:

```sh
scripts/client-instance.sh releases <instances dir> [--releases <dir>]
```

It reads every `client-instance.json` in the instances folder and lists each
release folder with its size and the instances that use it: `runs` (the
instance runs from it, `release.dir`) or `restore needs it` (`restore` moves
back to it, `lastUpgrade.from.dir`). It writes and deletes nothing. Remove by
hand only folders marked `not used`; this also frees disk for the 20 GB floor
that `watch` checks.

## Restore (move back after an upgrade; Greatstone only)

```sh
scripts/client-instance.sh restore <root> <backup file>
```

The backup must be the one `upgrade` made just before (the script prints it;
it is also `lastUpgrade.backupFile` in `client-instance.json`). Any other file
is refused. It does, in order:

1. If the instance runs: a safety backup (`pre-restore-*`) of the data made
   since the upgrade. Keep it; it is the only copy of that data.
2. `stop`.
3. Restores the backup into a fresh database of this instance only.
4. `start` with the script from the release folder before the upgrade.
5. Health check, as for `upgrade`.

Then run `verify`, and say on the issue which instance moved back, to which
tag. Files uploaded after the upgrade stay in `storage/`; only the database
goes back. A restore cannot turn a feature back on: `GSAM_MANAGED_CONFIG` is
never stored in the database.

Tested on a sandbox instance (upgrade, then restore, then health check and
`verify`):

```sh
scripts/client-instance/upgrade-restore.sandbox-test.sh <empty scratch dir> [from ref] [to ref]
```

## Pause, resume, archive, delete (GRE-1367)

Use these when a client stops, takes a break or leaves. Each is a named act:
`--operator` is the Greatstone person who runs it. Run them only with John's
go-ahead on the issue for a real client.

**Cost.** A paused or archived instance makes no new AI use, no runs and no
pause or archive fee. It still uses disk, backups and admin time. Those are
allocated costs: they stay in active-client economics and are not billed to
the client as a fee.

### Pause

```sh
CLIENT_INSTANCE_OPERATOR_PASSWORD=... scripts/client-instance.sh pause --root <root> \
  --operator <name> --reason "<why>"
```

The instance must run. In this order it:

1. pauses each active company in the app (GRE-1364): live runs and queued
   wakes are cancelled, timers and routines stop, every connection and AI
   grant is suspended. A company that was paused already is left as it is;
2. counts runs, cost events, finance events and invoices;
3. makes a backup (`pre-pause-*`);
4. records the pause in `client-instance.json` (`lifecycle: paused`);
5. sends a check-in that says `paused` (when registered with a hub);
6. stops the app.

Data, local backups and the off-host repository stay. While paused, `start`
is refused with exit code 3 (the systemd unit does not restart on it),
`offsite-backup` and `restore-check` say `skipped` and change nothing, and
`watch` reports `paused` and fails only if the app runs.

If `pause` stops after step 1 and before step 4, the companies are paused
but no pause is recorded, and `resume` refuses (`no pause record`). To
recover: sign in as the operator and resume each company in the app
(`POST /api/companies/<id>/resume` with `operator` and `reason`). Then run
`pause` again if the instance must still pause.

On a hosted server, after `pause`, stop the unit so systemd does not try to
start it: `sudo systemctl disable --now gsam-client@<code>`. Leave the watch
timer on; it keeps sending check-ins that say `paused`.

### Resume

```sh
CLIENT_INSTANCE_OPERATOR_PASSWORD=... scripts/client-instance.sh resume --root <root> \
  --operator <name> --reason "<why>"
```

It starts the app with the companies still paused, then counts the same rows
again. `PASS no new use while paused` means no run, cost event, finance event
or invoice was added (AT-4.6). If a row was added, it says `FAIL`, finishes
the resume and exits 1: find out why before the client uses the instance.
Then it resumes only the companies that `pause` paused, with the operator and
reason. Missed routine ticks are not replayed. Connections stay off until
each one is turned on again in the app and passes its health check. Run
`verify` next. On a hosted server: `sudo systemctl enable --now gsam-client@<code>`.

An archived instance can be resumed the same way. If another instance took
its ports, it gets new ones; the script says which.

### Archive (dormant)

```sh
scripts/client-instance.sh archive --root <root> --operator <name> \
  --retention-days <N> --offsite-config <file> --sandbox <empty dir> [--restic <bin>]
```

Only from `paused`. `<N>` is John's retention setting; there is no default
and the script holds no value. It:

1. starts the app only for a final backup (`archive-*`; the companies stay
   paused), then stops it;
2. sends the backups off the host (`offsite-backup`);
3. pulls the newest off-host copy into `--sandbox`, runs restore-check on it
   and deletes the copy. If this fails, nothing is archived and the instance
   stays paused;
4. checks both ports are free. Other instances may use them now;
5. records the archive date, the retention days and the retention end
   (`lifecycle: archived`), and sends a check-in that says `archived`.

The local data stays until a delete. When the retention end passes, `status`
shows `DUE FOR DELETION`. Nothing is deleted automatically.

### Delete

```sh
scripts/client-instance.sh delete --root <root> --confirm-code <code> \
  --approval <issue or ticket> --operator <name> \
  [--billing-config <file>] [--offsite-config <file>] [--watch-config <file>] \
  [--fleet-local-only yes] [--restic <bin>]
```

Only from `paused` or `archived`, with the app stopped. `--confirm-code` is
the instance code typed again. `--approval` is the issue or ticket where John
approved the deletion. Deletion follows John's approved retention and legal
policy; do not delete before it allows.

In this order it:

1. **Billing records (AT-4.10).** Greatstone's billing records are not
   deleted with the instance. When the instance holds any billing account or
   invoice, `delete` runs `billing-export` with `--billing-config` (see
   "Billing records outside the instance"). Without that flag, or if the
   export fails or does not read back, it stops and removes nothing. With no
   billing record it says so and goes on;
2. **Hub.** Sends a signed `delete` to the hub. The hub removes this
   instance's record and its check-ins, then the local hub key is deleted.
   If the hub refuses or cannot be reached, `delete` stops and removes
   nothing. If the hub had revoked the key, the spoke cannot ask: the key is
   deleted and the record says a hub admin must run
   `DELETE /api/fleet/instances/<id>` on the hub. With `--fleet-local-only yes`
   (the hub is gone), only the local key is deleted, with the same note;
3. removes every off-host snapshot of the code (`restic forget --prune`), the
   repository folder when it is local, the off-host key file and config
   file. On a Storage Box the empty repository folder stays: remove it there
   by hand;
4. removes the watch config file, when given (it holds the operator password);
5. removes the instance folder: database, data, local backups, logs, keys.

It leaves one record at `<instances dir>/deletions/<code>.json`: code, date,
operator, approval reference, the billing export file, what was removed
and what was not. No client
data. A second run finds nothing to delete and says when it was deleted.
On a hosted server, also `sudo systemctl disable --now gsam-watch@<code>.timer
gsam-offsite@<code>.timer gsam-restore-check@<code>.timer`.

### Prove it on a sandbox

```sh
RESTIC=/path/to/restic scripts/client-instance/lifecycle.sandbox-test.sh <empty scratch dir>
```

It makes a Managed sandbox instance and runs pause, resume (AT-4.6 PASS),
pause again, archive, the due-for-deletion line, the delete refusals and a
delete, then a second delete.

## Change the edition values

Edit only when section 5 of the product brief changes:
`scripts/client-instance/editions.ts`. Run its tests:

```sh
node cli/node_modules/tsx/dist/cli.mjs --test scripts/client-instance/editions.test.ts
```

The tag rules for `upgrade` and `restore`, and the `releases` listing, have their own tests:

```sh
node cli/node_modules/tsx/dist/cli.mjs --test scripts/client-instance/releases.test.ts
```

## The edition values for a Docker image

A client install from the Stable image (GRE-138, see "Stable image" in
`doc/GREATSTONE-WAY-OF-WORKING.md`) gets the same two values. Print them as
`KEY=VALUE` lines for `docker run --env-file`:

```sh
scripts/client-instance.sh edition-env --edition managed
scripts/client-instance.sh edition-env --edition managed-plus --passed-features enablePipelines
```

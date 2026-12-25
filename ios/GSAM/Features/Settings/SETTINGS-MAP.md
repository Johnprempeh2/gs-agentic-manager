# GSAM settings map: website → iPhone (APP-24, updated 23 Dec 2026)

Every settings page on the website, what it changes, the API behind it, who may change it, and where it lives in the iPhone app.

All paths are under `/api`. The "Who" column names the check the server runs. The app hides rows using the server's own answer:
- `GET /api/cli-auth/me` gives `memberships[].membershipRole`, `isInstanceAdmin` and `source`.
- `GET /api/health` gives `hiddenSettings` (the hosting operator's hide list).
- For connectors, `GET /tool-connections/:id/grants` gives `capabilities.canConfigure`.

## Native now? column

- **Native:** edits in the app.
- **Read:** shows in the app; changes open on the web.
- **Web:** a row with the "Opens on the web" hint that opens the exact page in the in-app Safari sheet.
- **—:** not offered on the phone.

## Roles

| Role | What it may do |
| --- | --- |
| Instance operator | `isInstanceAdmin`, or `source = local_implicit`. Passes every company check. |
| Owner | Owner/admin checks, plus `users:manage_permissions`. |
| Admin | Owner/admin checks, but not `users:manage_permissions`. |
| Operator | Only `tasks:assign`. "member" is the old name for this role. |
| Viewer | Read-only. The server refuses every write a viewer sends. |

## Map

| Page | Fields | API (read / save) | Who may change | Native now? | Notes |
| --- | --- | --- | --- | --- | --- |
| Company · General (`/company/settings`) | Name, description | GET `/companies/:id` · PATCH `/companies/:id {name, description}` | owner/admin/operator (`assertSameCompanyCeoAgentOrOwnerAdmin`) | **Native** (Company) | On cloud, a rename renumbers task prefixes. The app shows the prefix read-only. |
| Company · Logo | Logo upload/remove | POST `/companies/:id/logo` (multipart), then PATCH `{logoAssetId}` | owner/admin | **Native** (Company) | |
| Company · Hiring | Board approves new hires | PATCH `/companies/:id {requireBoardApprovalForNewAgents}` | owner/admin | **Native** (toggle) | |
| Company · Agent hours | Hourly wage | PATCH `{minimumWageHourlyCents}` | owner/admin | **Native** (Company) | |
| Company · Default lead | Default chat agent | PATCH `/companies/:id {defaultChatAgentId}` | owner/admin | **Native** (the app's existing lead picker, via `gsam://settings/lead`) | |
| Company · Pause / resume | Reason, operator | POST `/companies/:id/pause`, `/resume` | `assertCompanyOwnerOrAdmin` | **Native** (Pause or archive) | |
| Company · Archive | — | POST `/companies/:id/archive` | owner/admin | **Native** (Pause or archive) | |
| Company · Delete | The company's name, typed | DELETE `/companies/:id` | owner or instance admin, and only when `GET /health` → `features.companyDeletionEnabled` | **Native** (Delete the company) + typed name + Face ID | On the website it is on the Companies page. |
| Company · Agents & work tab | runAdmission, team catalog filter/add mode, interaction governance | PATCH `/instance/settings/general`; PATCH `/companies/:id {interactionResolverGovernance}` | instance admin; owner/admin | **Native** (How much agents run at once; Board email and teams; Company) | A group is read again before it is saved, since the server replaces it whole. Lower limits warn first. |
| Company · Security tab | requireTwoStepSignIn, censorUsernameInLogs, sign-in activity | PATCH `/instance/settings/general`; GET `/instance/sign-in-activity` | instance admin | **Native** (Server security) | Two-step for everyone warns about lock-outs. The server refuses it until the operator has their own on. |
| Company · Backups & data tab | backupRetention, feedback sharing | PATCH `/instance/settings/general` | instance admin | **Native** (Backups and data) | Keeping backups for less time warns first. |
| Company · AI access route / voice calls | Route, voice settings | PATCH `/instance/settings/general {aiAccessRoute, voiceCalls}` | instance admin | **Native** (AI access route; Voice calls) | |
| Members (`/company/settings/members`) | Role, status, grants, archive/handover/restore, reset 2FA, join requests | GET `/companies/:id/members`, `/join-requests`; PATCH `/members/:memberId[/role-and-grants]`, POST `…/archive` etc. | `users:manage_permissions`; `joins:approve` | **Native** (Members and roles) | |
| Invites (`?tab=invites`) | Join type, role, message | POST `/companies/:id/invites`; POST `/invites/:id/revoke` | `users:invite` | **Native** (Invite someone) | |
| Secrets (`/company/settings/secrets`) | Company secrets, vaults, user secrets, proposals | GET/POST `/companies/:id/secrets`, PATCH/DELETE `/secrets/:id` | owner/admin/operator (`assertSecretDefinitionAdmin`) | **Native** (Secrets; values are typed, sent and cleared, never read back) | User secrets are on their own page: Your keys (`/companies/:id/me/user-secrets`, `/companies/:id/user-secret-definitions`). Vaults stay on the website. |
| Integrations (`/company/settings/integrations`) | Read-only hub | list GETs | — | **Native** (Integrations) | |
| Integrations · What needs a key | Which keys are missing | GET `/companies/:id/integration-keys` | read only | **Native** (What needs a key) | Values are never sent. Keys are added on the computer that runs GSAM, as on the website. |
| Pipelines access | Agent × pipeline matrix | GET `/companies/:id/pipeline-access`; PUT `/companies/:id/pipeline-access/agents/:agentId` | `users:manage_permissions`; others read | **Native** (Pipelines access, and each agent's Permissions) | Shown only while `enablePipelines` is on. |
| Environments (`/company/settings/instance/environments`) | CRUD, probe, default | `/companies/:id/environments`, `/environments/:id`, PATCH `/instance/settings {defaultEnvironmentId}` | instance admin | **Native** (Environments) | A typed SSH key is sent once and never read back. Saving an image from a sandbox stays on the website: it needs a terminal. |
| Instance access | Promote/demote, per-user company access | `/admin/users/*` | instance admin | **Native** + Face ID (Instance access) | |
| Fleet (hub only) | Instances, licences, orders | `/fleet/*` | instance admin | — | Greatstone hub only. Returns 404 elsewhere. |
| Get help (`/company/settings/get-help`) | Support tickets | GET/POST `/companies/:id/client-support/tickets` | board + company access | **Native** (Get help) | |
| Export | What goes | POST `/companies/:id/exports/preview`, `/exports`; GET `/export/fidelity` | owner/admin | **Native** + Face ID | Shows what is in the file first. The phone also blanks secret-looking values and, unless asked, every setting's value. The file is deleted when the share sheet closes. |
| Import | File, target, clashes, what to bring, paused start | POST `/companies/import/preview`, `/companies/import?async=1`, `/companies/import/transfers…` (over 48 MB); GET `/companies/import/jobs/:id` | owner/admin in the app; a new company needs instance admin | **Native** + Face ID | Shows every change first. Hidden on cloud. From a file only: the website also takes a GitHub link, single files and new names. |
| Experimental | Instance feature flags, plan, board secretary | PATCH `/instance/settings/experimental`; `/instance/entitlements` | instance admin | **Native** (Experimental) | |
| Plugins | Install/enable/config/folders/remove | `/plugins/*` | instance admin | **Native** (Plugins) | Installing names the package or folder, asks, then Face ID. Logs and job history are not shown. |
| Adapters | Install/offer/override/reload/update/remove | `/adapters/*` | instance admin | **Native** (Adapters) | Turning one off says how many agents use it. |
| Plugin settings pages | Plugin UI | — | — | — | Web code drawn by the plugin; the app says so and still edits its declared settings. |
| **Connectors / Apps** (`/apps`) | List, health, last used, errors | GET `/companies/:id/tools/connections` | any member (server filters personal ones) | **Native** (Connectors) | States: connected, needs attention (`requiresReauthorization`, draft, health `degraded/failed/error/missing_secret`), off (`enabled=false`, disabled, company pause). |
| Connectors · catalog | Search, categories | GET `/companies/:id/tools/gallery` | board + company access | **Native** (Add a connector) | |
| Connectors · connect (OAuth) | Own sign-in app where the provider needs one | POST `/companies/:id/tools/apps/connect {galleryKey, connectionMethodKey, grantKind, oauthClient?, resumeConnectionId?}` → `auth.startUrl`; PUT `/tool-connections/:id/installs` | members connect personally; shared needs `tools:manage_connections` | **Native** | Opens in the in-app Safari sheet (it has the GSAM login the callback needs) only if all of these hold: HTTPS; no cloud hand-off; `redirect_uri` is this server's `/api/tools/oauth/callback`. Otherwise the app says why it did not. The result is read from the connection and `tool_app.oauth_failed`. |
| Connectors · connect (key, address, settings) | Credential, tenant and extension fields | same endpoint, `credentialValues` by config path, `configValues`, `link`; then POST `/tools/apps/:id/finish` | same | **Native** | `SecureField`. Sent once and cleared from the form. Never stored, cached or logged. AI logins use POST `/companies/:id/ai-connections`. Chat bots and inboxes open on the web. |
| Connectors · reconnect (OAuth) | — | POST `/tools/oauth/:id/start {asCurrentUser?}` | configure, or own personal grant | **Native** ("Sign in again") | Same URL rule as connect. |
| Connectors · reconnect (API key) | New key | POST `/tool-connections/:id/reconnect` | configure | **Native** ("Replace the key") | |
| Connectors · test | — | POST `/tool-connections/:id/health-check` | configure (personal: access) | **Native** | |
| Connectors · pause/resume | enabled | PATCH `/tool-connections/:id {enabled}`; POST `/reenable-after-pause` | `canConfigure` | **Native** (toggle) | |
| Connectors · who may use it | Grants, installs, actions | GET `/grants`, `/installs`, `/catalog`, `/tools/profiles`, `/tools/policies`; POST `/companies/:id/tools/apps/:id/finish` | read: board; edit: `canConfigure` | **Native** ("Agents and actions") | Every save sends the whole set. |
| Connectors · remove a sign-in | — | DELETE `/tool-connections/:id/grants/:grantId` | own grant, creator or manager (`capabilities.canRevoke`) | **Native** + Face ID | |
| Connectors · disconnect | — | DELETE `/tool-connections/:id` | `canConfigure` | **Native** + confirmation + Face ID | |
| Mailboxes (`/apps/mailboxes`) | Connect, agents, drafts | `/companies/:id/mailboxes/*` | `tools:manage_connections` | **Native** ("Mailboxes") | Google and Microsoft sign in from the app. A server that cannot hand the sign-in back to it (before PR 1661) keeps the website link. |
| Agent access (`/apps/access`) | What each agent can reach, and whether it works | GET `/companies/:id/tools/agent-access` | tools permissions | **Native** | A row opens that connector's agents and actions. |
| Gateways, BYO, advanced (`/apps/gateways`, `/apps/advanced/*`) | — | — | tools:admin | — | Reached from the web Apps page. |
| Costs / budgets (`/activity/costs`, `/activity/budgets`) | Spend, policies, incidents | GET `/companies/:id/budgets/overview`; POST `/budgets/policies` | owner/admin within the authority ceiling | **Native** (Budgets, Costs) | |
| Company monthly budget | budgetMonthlyCents | PATCH `/companies/:id/budgets {budgetMonthlyCents}` | `assertBudgetWriter` (owner/admin) + ceiling | **Native** (number) | Deliberately not PATCH `/companies/:id`, which skips the ceiling. |
| Agent budgets | budgetMonthlyCents | PATCH `/agents/:id/budgets` | owner/admin | **Native** (Budgets) | |
| Billing (`/billing`) | Account, cancel | GET `/instance/billing-account` | billing operator; owner/admin cancel | **Read** (Plan and billing) | Plan, usage and invoices. No payment in the app (App Store rules); changes go through a support ticket. |
| Notifications (`/notifications`) | Decisions, tasks, chat, summaries, quiet hours, pause | GET/PATCH `/companies/:id/notification-preferences` | board + company access (viewers are read-only) | **Native** (existing NotificationSettingsView) | |
| Profile (`/company/settings/instance/profile`) | Name | GET/PATCH `/auth/profile {name}` | self | **Native** | |
| Profile · avatar | Image | POST `/companies/:id/assets/images`, PATCH `/auth/profile {image}` | self | **Native** (Your profile) | |
| Profile · two-step sign-in | Enable/disable | POST `/auth/two-factor/enable {password}` etc.; GET `/auth/two-step-status` | self, browser session only | **Native** + Face ID | The app's key cannot do it, so the page signs in with the password for that one change, in memory only, then signs out. |
| Profile · signed-in devices | Sessions | GET `/auth/sessions`; POST `/auth/sessions/:id/revoke`, `/revoke-others` | self | **Native** + Face ID | The app signs in with a key, so every website sign-in is revocable here. |
| Profile · sign-in history | Events | GET `/auth/sign-in-history` | self | **Native** (Sign-in history) | |
| API keys (no web page) | Personal board keys | GET `/board-api-keys`; DELETE `/board-api-keys/:id` | self | **Native** + Face ID | This device's key (`keyId` from `/cli-auth/me`) is marked and can't be revoked here. Use Sign out. |
| Keyboard shortcuts | Toggle | PATCH `/auth/preferences` | self | — | Web-only feature. |
| Appearance | Theme | localStorage (web) / `@AppStorage` (app) | self | **Native** | Per device. |
| Skills (`/skills`) | Company skills, versions, sharing | `/companies/:id/skills`, `…/:skillId/versions` | skill policy | **Native** (SKILL.md, versions, sharing, add, delete) | Going back to a version saves it as a new one. Tests and extra files stay on the website; nothing in the app links there. |
| Agents (`/agents/:id/:tab`) | name, title, icon, reportsTo, adapter, runtime, instructions, budget, status | GET `/agents/:id`; PATCH `/agents/:id`, `/agents/:id/permissions`; PATCH `/companies/:id/memory/grants` | company access; pause/budget need board; adapter changes need `agents:configure`; website, commerce and pipelines need `users:manage_permissions` | **Native** (Agents) | Details, AI account, model, effort, timers and limits, environment, environment variables, every permission, trust, instructions, let go. |
| Routines (`/routines`) | Name, instructions, agent, project, times, overlap, missed runs, on/off | GET/POST `/companies/:id/routines`; GET/PATCH `/routines/:id`; POST `/routines/:id/triggers`, `/routines/:id/run`; PATCH/DELETE `/routine-triggers/:id` | `tasks:assign`; others read | **Native** (Routines) | A save sends the revision it read, so another person's change is not lost. Webhook starts, variables, folders and older versions are changed on the website. |
| Hire an agent (`/agents/new`) | Wizard | POST `/companies/:id/agent-hires` | `agents:create` | **Native** (Hire an agent) | Uses an AI account that is already connected; tested first with POST `/companies/:id/adapters/:type/test-environment`, then POST `/companies/:id/agent-hires`. |
| Commerce, Releases | Read-only views | — | — | — | Not settings. |

## App-only settings (no website page)

| Setting | Where |
| --- | --- |
| Decision alerts permission and Check now | You |
| Show meetings on Today | You |
| Shake to report, Report a problem | You |
| Daily rhythm, Lock Screen Live Activity | Notifications |
| What's new (highlights), Update log (full history) | You / About |
| Show the tour | You |
| Widgets (what there is, how to add one, which are in place) | You |
| Another device (QR code with the server address, `gsam://connect?server=…`) | You / Invite someone |

## Still on the website

No row. `SettingsWebTests` fails if one is added. Inside Mailboxes, signing in with Google or Microsoft opens the website only on a server that cannot hand the sign-in back to the app.

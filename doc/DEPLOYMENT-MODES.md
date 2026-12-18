# Deployment Modes

Status: Canonical deployment and auth mode model  
Date: 2026-02-23

### Credential sign-in during an upgrade

The account create hook keeps `local:credential` on new email/password accounts
so a surviving Better Auth 1.7.2 process can still sign those users in during an
upgrade. This internal field is not client input. Better Auth 1.7.16 still owns
account lookup and the unique `(provider_id, account_id)` key. Existing NULL
issuer rows remain readable by the new version.

## 1. Purpose

GS Agentic Manager supports two runtime modes:

1. `local_trusted`
2. `authenticated`

`authenticated` supports two exposure policies:

1. `private`
2. `public`

This keeps one authenticated auth stack while still separating low-friction private-network defaults from internet-facing hardening requirements.

GS Agentic Manager now treats **bind** as a separate concern from auth:

- auth model: `local_trusted` vs `authenticated`, plus `private/public`
- reachability model: `server.bind = loopback | lan | tailnet | custom`

## 2. Canonical Model

| Runtime Mode | Exposure | Human auth | Primary use |
|---|---|---|---|
| `local_trusted` | n/a | No login required | Single-operator local machine workflow |
| `authenticated` | `private` | Login required | Private-network access (for example Tailscale/VPN/LAN) |
| `authenticated` | `public` | Login required | Internet-facing/cloud deployment |

## Reachability Model

| Bind | Meaning | Typical use |
|---|---|---|
| `loopback` | Listen on localhost only | default local usage, reverse-proxy deployments |
| `lan` | Listen on all interfaces (`0.0.0.0`) | LAN/VPN/private-network access |
| `tailnet` | Listen on a detected Tailscale IP | Tailscale-only access |
| `custom` | Listen on an explicit host/IP | advanced interface-specific setups |

## 3. Security Policy

### Baseline HTTP Security Headers

In every mode the server disables `X-Powered-By` and sends `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, a `frame-ancestors 'self'` policy, `Referrer-Policy: strict-origin-when-cross-origin` and a `Permissions-Policy` that allows only the microphone (for our own pages) (`server/src/middleware/security-headers.ts`). `Strict-Transport-Security` is sent when the public address is HTTPS. `/api/*` responses without their own `Cache-Control` get `private, no-store`, and JSON `/api/*` responses without their own policy get `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`. In `authenticated` mode `GET /api/openapi.json` needs a signed-in board user or an agent key.

## `local_trusted`

- loopback-only host binding
- no human login flow
- optimized for fastest local startup
- agent identity is independent of human auth: because this mode never
  initializes Better Auth, `BETTER_AUTH_SECRET` is not required to boot, so the
  agent run-token signing secret is generated once and persisted at
  `<instanceRoot>/secrets/agent-jwt.key` (mode `0600`). This is what lets a
  local run receive `GSAM_API_KEY`, authenticate to `/api/agents/me/*`, and have
  its comments and status writes attributed to the agent rather than the
  `local-board` principal. Set `GSAM_AGENT_JWT_SECRET` to override it; delete
  the file to rotate it (outstanding run tokens stop verifying).
- implicit board access belongs to the operator's own local processes. On Linux and macOS, a request that comes from inside an agent run's process tree receives no implicit board access and must authenticate with the run's own credentials. On Linux, a request whose process the server cannot inspect receives implicit board access only when every same-user process that the server cannot inspect has a readable operator parent chain outside any agent run. Requests over IPv4 and IPv6 loopback are covered. If the platform has no process inspection, or `/proc/net/tcp` and `/proc/net/tcp6` cannot be read, the server keeps the previous behavior and logs a warning. Other platforms keep the previous behavior.
- the process check identifies agent runs by their process tree and run markers. A process that an agent run detaches from its tree and starts with an empty environment carries neither, so on its own the check cannot stop it. Set `GSAM_LOCAL_OPERATOR_CREDENTIAL=required` to close that gap: implicit board access then also requires the operator credential. The process check still applies. Any value other than `off`, `false`, `0` or `no`, including an empty one, turns the credential on; the server logs a warning for a value it does not recognize.
  - the operator credential is a key in `secrets/local-operator.key` next to the instance's config file (`<instance>/secrets/local-operator.key` for the standard layout). The server and `gsam open` find the same file whether the instance was chosen with `--instance`, `--config` or the environment. The server creates it with owner-only permissions on first use and restores those permissions on an existing key. Agent environments never receive it.
  - browsers sign in through a one-time link that expires after 10 minutes. `gsam onboard`, and any server started with `GSAM_OPEN_ON_LISTEN=true`, open the board with that link. `gsam open` opens a fresh link for the running server, or prints it with `--no-browser`. Use `--instance <id>` or `--config <path>` to pick a named instance. A browser that is not signed in sees a screen that asks the operator to run `gsam open`.
  - the link gives the board page a token through the URL fragment. The page keeps the token in its own origin's storage and sends it as a header on its own requests. A browser cannot set headers on a WebSocket, so the page adds the token as a query parameter to its live-events and plugin sockets only. The server accepts that parameter on socket upgrades only and never passes it to plugin code. Pages served by other local servers cannot read it, even on the same host name.
  - browsers send cookies to every port on a host, so a cookie never grants board actions. The sign-in also sets an `HttpOnly`, `SameSite=Strict` cookie, named per instance, that only lets the browser read attachments, assets, workspace files and agent instruction files it loads directly, and plugin event streams. Any local server the browser visits can receive that cookie. Its value rotates and stops working within a day, and the board page renews it with its header token.
  - the CLI and local assistants use a board key. Run `gsam auth login`, approve the request in the signed-in browser, and the CLI stores the key.
  - agent-run code running as the same OS user can still read the operator's files. Run agents with a filesystem sandbox that hides `~/.gsam/instances/<id>/secrets`, or as a separate OS user, when you need that boundary to hold against a deliberate attempt.

## `authenticated + private`

- login required
- low-friction URL handling (`auto` base URL mode)
- private-host trust policy required
- Better Auth request rate limiting is off by default for private mode to keep local/LAN repair loops from locking out the operator; set `GSAM_AUTH_RATE_LIMIT_ENABLED=true` to opt in
- bind can be `loopback`, `lan`, `tailnet`, or `custom`

## `authenticated + public`

- login required
- explicit public URL required
- stricter deployment checks and failures in doctor
- Better Auth request rate limiting is on by default; set `GSAM_AUTH_RATE_LIMIT_ENABLED=false` only when an explicit front-door limiter covers the deployment
- recommended bind is `loopback` behind a reverse proxy; direct `lan/custom` is advanced
- local stdio MCP runtime slots fail closed by default; set `GSAM_TRUSTED_MCP_RUNTIME_HOST` only when a trusted worker/runtime host is configured to supervise those processes. Remote HTTP MCP remains the preferred public-hosted path.

### Paperclip Cloud warm-pool identity

A Cloud-managed warm-pool process initially boots under a `pool-*` origin. It
receives only Cloud's public verification set in
`GSAM_CLOUD_RUNTIME_IDENTITY_JWKS`. Before Cloud activates a claimed stack,
the existing server-to-server health request carries a short-lived Ed25519 JWS
that binds the immutable `GSAM_CLOUD_STACK_ID`, pool claim, previous
origin, canonical HTTPS origin, and slug. GS Agentic Manager verifies and persists that
one-time assertion, updates its live public/API URL provider, and acknowledges
the exact origin in `/api/health` before the first user request is admitted.

The Harness signing private key is never present in GS Agentic Manager, browsers, or
other tenant stacks. A different claim or destination cannot replace the
persisted identity. On restart, the durable identity is loaded before auth,
routes, and child-runtime configuration, even when provider variables are
temporarily stale. Self-hosted deployments continue to use their configured
`GSAM_PUBLIC_URL` and do not participate in this protocol.

## 4. Onboarding UX Contract

Default onboarding remains interactive and flagless:

```sh
pnpm gsam onboard
```

Server prompt behavior:

1. quickstart `--yes` defaults to `server.bind=loopback` and therefore `local_trusted/private`
2. advanced server setup asks reachability first:
- `Trusted local` → `bind=loopback`, `local_trusted/private`
- `Private network` → `bind=lan`, `authenticated/private`
- `Tailnet` → `bind=tailnet`, `authenticated/private`
- `Custom` → manual mode/exposure/host entry
3. raw host entry is only required for the `Custom` path
4. explicit public URL is only required for `authenticated + public`

Examples:

```sh
pnpm gsam onboard --yes
npx gsam onboard --yes --bind lan
npx gsam run --bind tailnet
```

`configure --section server` follows the same interactive behavior.

## 5. Doctor UX Contract

Default doctor remains flagless:

```sh
pnpm gsam doctor
```

Doctor reads configured mode/exposure and applies mode-aware checks. Optional override flags are secondary.

## 6. Board/User Integration Contract

Board identity must be represented by a real DB user principal for user-based features to work consistently.

Required integration points:

- real user row in `authUsers` for Board identity
- `instance_user_roles` entry for Board admin authority
- `company_memberships` integration for user-level task assignment and access

This is required because user assignment paths validate active membership for `assigneeUserId`.

## 7. Local Trusted -> Authenticated Claim Flow

When running `authenticated` mode, if the only instance admin is `local-board`, GS Agentic Manager emits a startup warning with a one-time high-entropy claim URL.

- URL format: `/board-claim/<token>?code=<code>`
- intended use: signed-in human claims board ownership
- claim action:
  - promotes current signed-in user to `instance_admin`
  - demotes `local-board` admin role
  - ensures active owner membership for the claiming user across existing companies

This prevents lockout when a user migrates from long-running local trusted usage to authenticated mode.

## 8. First Admin Setup For Fresh Authenticated Installs

Fresh authenticated installs start in `bootstrap_pending` until the first
`instance_admin` exists.

For `authenticated/private`, GS Agentic Manager supports a browser-first setup path:

1. open the GS Agentic Manager URL from the private network or appliance UI
2. sign in or create a GS Agentic Manager account
3. choose `Claim this instance` on the setup screen

That browser claim promotes the signed-in session user to the first instance
admin and then falls through to normal onboarding. The endpoint is available
only to real browser session actors in `authenticated/private`; unauthenticated
requests, agent keys, board API keys, and local implicit board actors are
rejected.

This is intentionally a first-claim bootstrap contract: before an instance
admin exists, the first authenticated browser session that completes the claim
wins. Operators must keep a `bootstrap_pending` private deployment on a trusted
network and complete setup before admitting untrusted users. This behavior is
not an account-recovery or public-deployment mechanism.

The CLI fallback remains supported in all authenticated setup states:

```sh
pnpm gsam auth bootstrap-ceo
```

That command prints a one-time first-admin invite URL. Browser claim and
bootstrap invite acceptance share the same first-admin transaction, so whichever
path wins first makes later attempts return a conflict.

For `authenticated/public`, browser first-admin claim is intentionally disabled.
Public deployments must use the high-entropy bootstrap invite path unless a
future public-hosted setup design explicitly changes this policy.

## 9. Current Code Reality (As Of 2026-02-23)

- runtime values are `local_trusted | authenticated`
- `authenticated` uses Better Auth sessions and bootstrap invite flow
- `local_trusted` ensures a real local Board user principal in `authUsers` with `instance_user_roles` admin access
- company creation ensures creator membership in `company_memberships` so user assignment/access flows remain consistent

## 10. Naming and Compatibility Policy

- canonical naming is `local_trusted` and `authenticated` with `private/public` exposure
- no long-term compatibility alias layer for discarded naming variants

## 11. Relationship to Other Docs

- implementation plan: `doc/plans/2026-02-23-deployment-auth-mode-consolidation.md`
- V1 contract: `doc/SPEC-implementation.md`
- operator workflows: `doc/DEVELOPING.md` and `doc/CLI.md`
- invite/join state map: `doc/spec/invite-flow.md`

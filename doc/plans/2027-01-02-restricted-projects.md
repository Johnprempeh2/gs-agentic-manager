# Restricted projects: leadership controls who sees what

Date: 2 January 2027. Status: first slice built.

## Direction

John: leadership must be able to control which projects and other things
people can see, and manage that access properly. It must work on client
instances too, not only Greatstone.

Decided (John, 2 Jan 2027): company owners and admins always see every
project. Projects stay open to everyone by default.

## Model

- `projects.access_mode`: `everyone` (default) or `restricted`.
- `project_access_grants`: the people (`user`) and member teams (`team`) who
  may see a restricted project. Teams are the existing member teams from
  Settings, Members, Teams and AI access.
- Who bypasses the list: `bypassesProjectRestrictions` in
  `server/src/services/project-access.ts`. Owners and admins today. The local
  board and instance admins also see everything.
- Only owners and admins change access (`PUT /api/projects/:id/access`). Each
  change writes a `project.access_updated` activity row.

## Where the wall holds

- Authorization: `decideBase` in `server/src/services/authorization.ts` denies
  `project:read`, `issue:read`, `issue:comment`, `issue:mutate` and other
  project or task actions with `deny_project_restricted`. The responsible-user
  intersection calls the same check, so an agent run acting for a person sees
  only what that person sees.
- Shared route lookup: `getAccessibleResource` answers 404 for any resource
  with a `projectId` in a project the person cannot see.
- Project routes: any `/projects/:id/...` route answers 404; the projects list
  drops restricted projects.
- Task lists and task search (`GET /companies/:id/issues`) and company search
  (tasks, comments, documents on tasks, projects).
- Company activity feed (`GET /companies/:id/activity`), work folder rows included.
- Blocked task list and its count (`GET /companies/:id/issues?attention=blocked`,
  `GET /companies/:id/issues/count?attention=blocked`).
- Live events: each signed-in person's socket drops events that name a hidden
  project, a task or work folder in one, or an agent run on such a task
  (`server/src/realtime/live-event-project-filter.ts`). Hidden projects, and
  which project each task is in, are re-read at most every 10 seconds, and an event that can't be checked is not
  sent.
- Decisions list (`GET /companies/:id/decisions`) drops decisions that act on a
  task in a hidden project.
- Work folder lists (`GET /companies/:id/execution-workspaces` and
  `/workspace-overview`), totals included.
- Memory already had hard walls (`restricted_project` and `client` scopes need
  a named grant); nothing changed there.

## Known gaps (next slices)

- Aggregate counts on the dashboard and costs pages still count tasks in
  restricted projects (numbers only, no titles).
- Agents acting for nobody (routines, the night shift) keep company-wide reach,
  as they do today. An agent assigned work in a restricted project can still
  mention it in a group chat or a message to someone not on the list.
- Standalone documents, deliverables and goals that are not tied to a task in
  the project are not yet filtered.
- WhatsApp and iMessage mirrors follow the Messages rules, which follow the
  chat owner, not project access.
- Restricting a project does not move its memory into a `restricted_project`
  memory scope; an admin does that in Memory.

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
  An agent's own socket gets only the projects that agent works on.
- Decisions list (`GET /companies/:id/decisions`) drops decisions that act on a
  task in a hidden project.
- Work folder lists (`GET /companies/:id/execution-workspaces` and
  `/workspace-overview`), totals included.
- Memory already had hard walls (`restricted_project` and `client` scopes need
  a named grant); nothing changed there.

- Deliverables, builds and prototypes in a hidden project; goals whose only
  projects are hidden; dashboard task totals; costs by project.

## Agents

Agent runs usually act for the company's default person, an owner, so the
person rule alone would let every routine see everything. An agent run
therefore also follows where it runs (`agentRunProjectViewer`):

- In a person's own chat with the agent: what that person sees.
- In a group chat: only what every person in the chat can see (owners and
  admins in the chat add no limit).
- Anywhere else (routines, task work, the night shift): only projects the
  agent works on. That is the project's lead agent, agents with a task in it,
  and agents leadership adds on the project's access list.
- An agent key used with no run, or naming a run that is not its own, gets the
  agent rule as well as the person's, so leaving the run out opens nothing.
- Nobody can place work where they cannot see: creating or moving a task into
  a restricted project (or under a task in one), a child task, and a routine's
  create, update, manual run (including a project override) and revision
  restore (checked against the saved revision) answer like a missing project.
  Accepting an agent's suggested tasks checks the person accepting. Without this an agent could
  move its own task into the project and then qualify as working on it.
- The routines list leaves out routines in projects the requester cannot see.

`AGENTS_NEED_PROJECT_ACCESS` in `server/src/services/project-access.ts`
switches the third rule off if leadership prefers routines to keep
company-wide reach.

## Known gaps

- An agent that may see a restricted project (say its lead agent) can still
  write about it in a place others read, such as a task in an open project.
  Leadership chooses which agents work on restricted projects.
- WhatsApp and iMessage mirrors follow the Messages rules for the chat.
- Restricting a project does not move its memory into a `restricted_project`
  memory scope; an admin does that in Memory.

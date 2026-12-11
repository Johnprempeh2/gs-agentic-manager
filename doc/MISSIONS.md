# Missions

Missions turn a goal or an errand that a person mentions in chat into a plan
that an agent runs to the end. John asked for this on 11 Dec 2026: "I decided
to do a Schengen visa application and it just wrote it like a normal workflow."

## Flow

1. **Spot.** In a direct chat, an executive agent (Everest, the C-suite, team
   leads) gets a "Missions" note in its turn. The note tells the agent to
   listen for goals with real steps (a visa, a move, a hire, a filing, a trip),
   to research them, and to propose a mission instead of only answering.
2. **Propose.** The agent calls `POST /api/agents/me/missions` (MCP
   `missions_propose`). The server stores the plan on a `mission_plan`
   approval that is routed to the person, and sends one message with the plan
   card in their chat. On a mirrored phone chat the card arrives as an
   `APPROVE <code>` text. If the person answers in words with a clear yes
   ("yes", "go ahead", a thumbs up), the agent calls
   `POST /api/agents/me/missions/{approvalId}/start` with their message id
   (MCP `missions_start_from_reply`). The server checks that the message is
   theirs, in the chat that carries the card, after it, short and a plain yes
   (`isClearYes`); then it approves in their name.
3. **Set up.** When the person taps **Set it up** (or texts the code), the
   approve route calls `missionService.applyApproval`:
   - one mission task (`origin_kind = mission`), owned by the agent, for the
     person, with the plan, the checklist and the run instructions;
   - one child task per step: agent steps go to the agent (or the named
     agent), person steps go to the person, and `after` becomes blocked-by
     links. The mission task is never blocked by its steps, because GSAM
     cancels runs on a task with open blockers, and the agent must run on it;
   - agent steps with nothing before them wake at once; the owning agent wakes
     on the mission with `approval_approved`;
   - the first check-in is set at 09:00 London after the chosen cadence.
   If any part fails, the card goes back to pending and nothing stays half made.
4. **Drive.** As steps finish, the scheduler tick sends the person one short
   text from the owning agent: what is done, how many of how many, and what is
   next (and whether it is theirs). No model call is made. The last step is
   left to the agent, which closes the mission itself. The scheduler also wakes the owning agent with `mission_check_in`
   when a check-in is due, and moves the next check-in first. The morning
   "Keep people posted" round also names each open mission's next step.
5. **Finish.** When every step is done, the sweep wakes the owning agent on
   the mission with `mission_steps_done`; it tells the person, saves a short
   playbook to memory, and closes it.

## API

| Route | Who | What |
| --- | --- | --- |
| `POST /api/agents/me/missions` | executive agent | Propose a plan to a person |
| `GET /api/agents/me/missions` | agent | Missions it runs (`all=true` includes closed) |
| `GET /api/agents/me/missions/{approvalId}` | agent | One mission with step status |
| `PATCH /api/agents/me/missions/{approvalId}` | agent that runs it | `pause` (optional `until` date), `resume`, `cancel`, or `check_in` with a new cadence, as the person asked (MCP `missions_update`) |
| `GET /api/companies/{companyId}/missions` | board | The signed-in person's missions |

The mission state (task ids, next check-in) lives on the approval payload, so
missions need no table of their own. A `mission_plan` approval cannot be made
through the general approvals route.

A paused mission gets no check-ins, reminders or progress texts. With `until`,
the next check-in is 09:00 London that day and it restarts by itself; without
it, it waits for `resume`. Cancelling closes the mission and its open steps.

## Missions strip

Messages shows open missions at the top of the conversation list: progress,
the done-by date and the next step (who does it and by when). A proposed
mission links to its plan until the person says yes.

## Standing orders

A standing order is something a person asks for on a schedule ("every Friday
at 5, send me the week's new leads"; "each morning, check for a visa slot and
tell me when one opens"). The agent sets it up from chat in one call:

- `POST /api/agents/me/standing-orders` (MCP `standing_orders_create`) makes a
  routine the agent runs for the person (`origin_kind = standing_order`,
  `origin_id` = their user id), with a schedule trigger in their time zone,
  and confirms in chat.
- `kind: report` sends a result each run; `kind: watch` sends only when the
  condition is met.
- `GET /api/agents/me/standing-orders` lists them; `DELETE
  /api/agents/me/standing-orders/{routineId}` stops one (the routine is
  archived). Messages shows active ones under the missions as "on repeat".

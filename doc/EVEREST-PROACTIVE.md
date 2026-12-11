# Everest acts ahead

The lead agent (Everest) and the executives who may message people do the work first and ask for one tap. They do not report and then wait. This page lists the parts and how they fit together.

## Night shift and Sunday memo

The server makes two routines for the lead agent once per company at startup. Archive a routine to turn it off for good.

- **Night shift** runs at 05:30 London (origin `night_shift`). It works the money radar, writes the top five follow-ups as `request_board_approval` approvals, preps the day, unsticks blocked work, and brings one idea that nobody asked for (an outside tender or partner programme counts). It then sends each person one "While you slept" message, with each approval as its own card.
- **Sunday memo** runs at 18:00 London on Sundays (origin `weekly_memo`). It covers the week in three lines, the risks, and three bets for next week. It ends with "Shall I set the three bets up?"

Code: `server/src/services/night-shift-routine.ts`.

## Money radar

`GET /api/agents/me/money-radar?limit=N` (executives only) applies plain rules to the CRM. It costs no AI. It lists:

| Finding | Rule |
| --- | --- |
| `enquiry_unanswered` | A website enquiry with no activity 24 hours after it arrived |
| `close_date_passed` | The expected close date has passed and the deal is still open |
| `engagement_pack_waiting` | The engagement pack was sent 7 or more days ago and is not accepted |
| `nda_waiting` | The NDA is still required after 7 quiet days past the first stage |
| `deal_gone_quiet` | Nothing has happened for 14 days |
| `client_gone_quiet` | A client organisation with no open case and no activity for 45 days |

Findings are ranked by value at stake (`fields.dealValue`, `fields.dealCurrency`), weighted by kind and by how cold they are. Code: `server/src/services/money-radar.ts`.

## Watches ("tell me when")

An agent sets a watch with MCP `watch_create` or `POST /api/agents/me/watches`. Each check is plain code, and the agent hears about it only when something changes.

- `page`: `{ url, contains? }` for a public page. With `contains`, the watch fires when that text appears. Without it, the watch fires on any change to the visible text. Fetches go through the remote HTTP guard, so private addresses are refused.
- `task`: `{ issueId }` fires on a status change or a comment from someone else.
- `deal`: `{ caseId }` fires on a stage change, a close or new activity.

`onChange: "wake"` (the default) opens a task for the agent (origin `agent_watch`, hidden from the Desk like other routine work). `onChange: "message"` sends the person a short note with no AI run. Watches run every 5 to 1440 minutes (pages at least every 10), end after 14 days unless `expiresAt` is set, back off on errors, and are marked failing after 6 errors in a row. There is a limit of 50 active watches per agent. The board sees them on the agent's Overview under "Keeping an eye on", with a Stop button. Code: `server/src/services/agent-watches.ts`, table `agent_watches`.

## Speed to lead

Every minute, a sweep finds website enquiries that arrived in the last 6 hours (and were submitted in the last 48 hours) and have no `speed_to_lead` task yet. For each one it opens a high-priority task for the lead agent and wakes it. The agent researches the enquiry, judges the fit, drafts the reply with two meeting times as an approval, and texts the owner "Reply APPROVE to send". The sweep makes at most 5 tasks per company per sweep. Code: `server/src/services/speed-to-lead.ts`.

## Assistant playbook

On every direct-chat turn, Everest and the executives get a short playbook (`server/src/services/assistant-playbook.ts`). It covers watches for "tell me when", delegation with report-back, keeping promises, trip copilot, meeting briefs, the money radar, charts for numbers, a decision journal (save the decision and the reasoning, then ask 30 days later how it turned out), and the case against before a big yes.

## Charts in chat

`POST /api/agents/me/charts` takes `{ kind: "bar" | "line", title, subtitle?, labels, series: [{ name, values }], unit?, unitPosition? }` and returns a 1200 by 750 PNG. The agent attaches the PNG to its reply, and the image then arrives in Messages and on the phone. Code: `server/src/services/agent-charts.ts`.

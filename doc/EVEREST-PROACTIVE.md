# Everest acts ahead

The lead agent (Everest) and the executives who may message people do the work first and ask for one tap. They do not report and then wait. This page lists the parts and how they fit together.

## Night shift and Sunday memo

The server makes two routines for the lead agent once per company at startup. Archive a routine to turn it off for good.

- **Night shift** runs at 05:30 London (origin `night_shift`). It works the money radar, writes the top five follow-ups as `request_board_approval` approvals, saves replies to unanswered client emails in the owner's Drafts folder when a mailbox is assigned to it, preps the day, unsticks blocked work, and brings one idea that nobody asked for (an outside tender or partner programme counts). It then sends each person one "While you slept" message, with each approval as its own card.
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
- `attention` (GRE-9094): `{}` with `userId`. Not polled. Company events that matter to the person are queued on the watch as they happen (`server/src/services/attention-watch.ts` listens to the live event stream): a task goes to `in_review` with them as a review participant or is assigned to them; a card or approval waits on them; a task goes to `blocked` and names them, another agent's run fails or times out, or a task is marked stuck; a new email arrives on a connected inbox, or a website lead; a release goes live or a release card (`live-release:` key) waits on them. Events within 5 minutes of the first go in one wake (reason `attention_events`, events in the wake payload, one `agent_watch` task). Between 21:00 and 07:00 UK time the wake waits until 07:00 unless an event is urgent (a client email, a critical task, or a title naming security or an outage). Each event has a key and is never queued twice. One per person per agent; it runs until cancelled.

`onChange: "wake"` (the default) opens a task for the agent (origin `agent_watch`, hidden from the Desk like other routine work). `onChange: "message"` sends the person a short note with no AI run. Watches run every 5 to 1440 minutes (pages at least every 10), end after 14 days unless `expiresAt` is set, back off on errors, and are marked failing after 6 errors in a row. There is a limit of 50 active watches per agent. The board sees them on the agent's Overview under "Keeping an eye on", with a Stop button. Code: `server/src/services/agent-watches.ts`, table `agent_watches`.

## Speed to lead

Every minute, a sweep finds website enquiries that arrived in the last 6 hours (and were submitted in the last 48 hours) and have no `speed_to_lead` task yet. For each one it opens a high-priority task for the lead agent and wakes it. The agent researches the enquiry, judges the fit, drafts the reply with two meeting times as an approval, and texts the owner "Reply APPROVE to send". The sweep makes at most 5 tasks per company per sweep. Code: `server/src/services/speed-to-lead.ts`.

## Assistant playbook

On every direct-chat turn, Everest and the executives get a short playbook (`server/src/services/assistant-playbook.ts`). It covers watches for "tell me when", delegation with report-back, keeping promises, trip copilot, meeting briefs, the money radar, charts for numbers, the decision journal, a calendar offer, and the case against before a big yes.

## Charts in chat

`POST /api/agents/me/charts` takes `{ kind: "bar" | "line", title, subtitle?, labels, series: [{ name, values }], unit?, unitPosition? }` and returns a 1200 by 750 PNG. The agent attaches the PNG to its reply, and the image then arrives in Messages and on the phone. Code: `server/src/services/agent-charts.ts`.

For leads, wins, the open pipeline or AI spend, `GET /api/agents/me/numbers?metric=new_leads|deals_won|pipeline_by_stage|ai_spend&months=6` returns a one-line answer, notes and a `chart` object that can be posted to the charts route as it is. Code: `server/src/services/company-numbers.ts`.

## What lands

`GET /api/agents/me/messages/insights` tells Everest how each person responds to its messages over the last 60 days: how often they reply within 12 hours, how fast they reply, how many approvals they decide, and which time of day, length and priority get answers. It ends with plain advice. The night shift reads it before writing the morning message. Code: `server/src/services/outreach-insights.ts`.

## Decision journal

When a person makes a real decision, Everest logs it with MCP `decision_log` (title, their reasoning, what they expect, confidence, category). After 30 days the server sends one message: "A month ago you decided X. Your reason: Y. How did it turn out? Reply good, mixed or bad." It asks again at 90 days unless the answer was a clear "good". Everest records the answer with `decision_review`. `decision_lessons` (`GET /api/agents/me/decisions/lessons`) turns the answers into judgement: hit rate, whether confident calls hold up, which kinds of decision go well or badly, and the notes from the ones that did not. The Sunday memo reads it. The board sees a "Decision journal" card on the agent's Overview once one is logged. Code: `server/src/services/agent-decisions.ts`, table `agent_decisions`.

## Self-healing org

`GET /api/agents/me/org-health` lists tasks past their due date and tasks due tomorrow and not started (promises about to break), agents in an error state, agents failing two or more runs in a day, paused agents holding open work, tasks in progress with no update for 3 days, tasks blocked for 2 days and todo tasks nobody owns. Each finding comes with the fix to try first. The night shift works it from the top and counts what it fixed. Code: `server/src/services/org-health.ts`.

## Meeting autopilot

A person links their calendar under Notifications, "Meeting briefs" (`PUT /api/companies/{companyId}/my-calendar`), or sends Everest the private iCal link (Google: Settings, the calendar, "Secret address in iCal format"; Outlook: publish the calendar as ICS; any `webcal://` link). Everest connects it with MCP `calendar_connect`. The server reads it on connect (a wrong link fails straight away) and then every 15 minutes, with a small built-in iCalendar reader that understands time zones, Windows zone names, repeats (daily, weekly by day, monthly by date or nth weekday, yearly), exceptions and moved occurrences. Only real meetings count: something with other guests or a meeting link, not all-day entries, cancelled ones or solo holds.

About 15 minutes before each meeting (`leadMinutes`, 0 to 120), the agent gets a task to send a brief of at most four lines: who, last touch, what they want, your ask. Five minutes after it ends, the agent gets a task to ask how it went and offer the follow-up email, CRM update and tasks. Each moment starts once. `calendar_upcoming` (`GET /api/agents/me/calendars/upcoming`) lists the next meetings, and the night shift uses it to prepare the day. The link is a secret: the API only ever shows its host, and the briefs never include it. Code: `server/src/services/meeting-autopilot.ts`, `server/src/services/ics.ts`, table `person_calendars`.

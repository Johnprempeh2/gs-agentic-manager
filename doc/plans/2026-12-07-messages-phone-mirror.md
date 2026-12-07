# One conversation across GSAM Messages and WhatsApp / iMessage

Requested by John, 7 Dec 2026: "the GSAM app messages should mirror what we have in WhatsApp, so it's a continuous flow." An agent chat in Messages and the same person's WhatsApp (or iMessage) chat with that agent are one conversation, not two sessions.

## What exists today (main 3864c02c9)

- Messages direct chats are issues with `conversationAgentId` + `conversationUserId` (`issuesSvc.getConversation`). Proactive sends (`agentMessageService.send`, #1341/#1353) add outreach comments there.
- Chat channels (`chat-channels.ts`) give Slack, Telegram, Discord, Teams, agentmail, `imessage-photon` and the private `whatsapp-web` pilot. Each new external conversation creates its own `chat_channel` issue (`persistTaskMutation`), so it is a separate session from Messages.
- Outbound uses a durable outbox: `chat_publications` rows, delivered by `processPendingPublications` through the adapter (`WhatsAppWebChatAdapter.postPublication` posts to the relay). Only Slack mirrors app-typed comments back out (`mirrorSlackBoardComment`, hooked in `issuesSvc.addComment`).
- The WhatsApp Web pilot is deliberately locked down: one sender, one bot number, config file, Ask mode, ACPX runner with deny-all permissions, no MCP, tool authority limited to `read_current_wake_comments` (`whatsappWebIssueBinding` drives `whatsappWebTurn` in heartbeat and the native executor).

## Target behaviour

1. Inbound: a message from a linked number lands in that person's direct chat with the agent as the person's own comment, and wakes the agent exactly like a message typed in Messages.
2. Outbound: every new comment in that direct chat that did not come from the phone is published to the phone: agent replies (whatever started the turn), proactive messages, round-ups, goal ideas, and what the person typed in the app ("You, in GSAM: ..."). Approval cards go out as text with "Reply APPROVE or REJECT"; an inbound reply of that form resolves the approval.
3. Per member: each member links their own number to an agent from Settings, verified with a one-time code sent to the phone. Unlinked numbers get nothing back.
4. Same powers: a turn started from a linked phone runs as that person with the same authority as Messages. This replaces the pilot's lockdown for mirrored chats (assumption; confirm with John).

## Build

Status (7 Dec): steps 1 to 3 built (`mirrorsMessagesChat`, `directChatIssue`, `enqueueMirroredChatComments` in `chat-channels.ts`; binding exclusion in `whatsapp-web-chat.ts`). John chose Photon for iMessage first. Approvals by reply and per-member WhatsApp numbers are follow-ups.

1. `chat_conversations` gains a mirror binding: for a direct-message thread whose principal resolves to a linked GSAM user, `persistTaskMutation` binds to `getConversation(company, assignedAgent, user)` (creating it as `agentMessageService.send` does) instead of creating a `chat_channel` issue. No `workMode: ask`.
2. `whatsappWebIssueBinding` excludes conversation issues, so app turns in a mirrored chat keep full tools.
3. `mirrorConversationComment` (generalising `mirrorSlackBoardComment`), called from `issuesSvc.addComment`: for a direct chat bound to an active mirrored conversation, enqueue a `chat_publications` row for user comments without an inbound `sourceChannel` and for agent comments not already published by the chat-run path (`isExplicitExternalAgentComment`). Outreach edits (same subject inside the hour) are not re-sent.
4. Phone links: migration 0437 `chat_phone_links` (company, user, agent, endpoint, address, verifiedAt). The WhatsApp transport accepts any linked sender instead of one config sender.
5. Tests: extend `chat-channels.integration.test.ts` (binding, both directions, no duplicates, unlinked sender refused).

## Transports

| Route | Cost | Fits | Notes |
| --- | --- | --- | --- |
| WhatsApp Web relay on the PC, spare number | Free | John and team now | Unofficial; WhatsApp may ask to re-link or restrict the number. Relay script exists (`scripts/whatsapp-web-relay.mjs`), written for the Mac; port to the PC (WSL). |
| WhatsApp Business Cloud API (Meta) | Replies inside 24h free; proactive template messages charged per message | Client instances | Needs Meta business verification, a number, approved templates for proactive messages. |
| iMessage via Photon (`imessage-photon` provider exists) | Paid | iMessage users | Third-party service. |
| iMessage via a Mac relay | Free | John only | Needs a Mac always on; the PC is Windows. |

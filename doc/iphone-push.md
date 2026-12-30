# iPhone app notifications (APNs)

The native iPhone app gets the same notifications as a phone browser with Web Push turned on: decisions, tasks given to you, finished work, deals, the morning summary and the weekly report. Each person's notification preferences and quiet hours apply.

The app registers its device token with `POST /api/companies/:companyId/push/apns` (`{ deviceToken, environment }`). It is stored as a push subscription with the endpoint `apns://<environment>/<token>`, and `deliver()` in `server/src/services/push-notifications.ts` sends it through `server/src/services/apns.ts`.

## Turning it on (operator)

1. In the Apple developer portal, open Keys, create a key with **Apple Push Notifications service (APNs)** enabled, and download the `.p8` file. Apple lets you download it only once.
2. Copy it to `<instance>/secrets/apns-key.p8` on the server (mode 600), or point `GSAM_APNS_KEY_FILE` at it.
3. Set `GSAM_APNS_KEY_ID` (the key's ID) and `GSAM_APNS_TEAM_ID` (your team ID). `GSAM_APNS_TOPIC` defaults to `com.greatstone.gsam`.
   Or, so a running server picks them up without a full restart (a hot release keeps the old environment), put them in `<instance>/secrets/apns.json`: `{ "keyId": "…", "teamId": "…" }`. The environment wins when both are set.
4. Restart the server.

Until the key is set, phones stay registered and nothing is sent to Apple. A token Apple reports as gone (`410`, `Unregistered`, `BadDeviceToken`) is deleted; the app registers again the next time it opens.

## Acting from the notification

The payload has `url` (the page to open) and `companyId`. Two kinds of push also have a category, so a long press shows actions:

| Push | `aps.category` | Extra keys |
| --- | --- | --- |
| A chat message (tag `chat:<issueId>`) | `GSAM_AGENT_MESSAGE` | `issueId`: the chat issue the reply goes to |
| One decision card | `GSAM_DECISION` | `cardId`, `companyId` |

A summary of several decisions, an outage notice and the other pushes have no category. Web push does not get `cardId`.

Every visible push also has `aps.filter-criteria`: `message`, `decision` or `update` (everything else). A Focus filter in the app sorts by it, so a person can let only some of them through while a Focus is on. iOS does the filtering on the phone.

## Keeping the Lock Screen current

When an agent finishes a task under a conversation the person started, the server checks how many of that conversation's tasks are done (cancelled ones do not count):

- **All of them:** one notification, "All 3 tasks are done", under the same choice as a finished task. It opens the conversation.
- **Some of them:** a silent push (`apns-push-type: background`, only `content-available`), sent to the iPhone app and never to a browser. The app wakes, then updates its Live Activity, widgets and badge. iOS limits how often it wakes an app, and never wakes one the person has swiped away.

Quiet hours and a pause hold both.

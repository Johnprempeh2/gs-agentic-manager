# GSAM for iPhone and iPad

A native SwiftUI app that shows what needs John's approval and what work is
blocked, across every GSAM company his login can see, and answers three Siri commands.

## Devices and screen sizes

One app for iPhone and iPad, iOS 18 or later. Screens lay out by width
(size class), never by device model, so iPad Split View, Stage Manager
windows and new screen sizes need no extra code:

- **Narrow** (every iPhone in portrait, iPad Slide Over and 1/3 Split View):
  tab bar at the bottom; a chat or task pushes full screen.
- **Wide** (iPad, and Plus or Pro Max iPhones in landscape): the list and the
  open chat or task sit side by side. On iPad the tabs can also open as a sidebar.
- Text, cards and chat bubbles stop at a readable width (`Design/Adaptive.swift`),
  so lines never run edge to edge on a 13-inch iPad.
- Resizing a window across the breakpoint keeps the open chat or task open.

CI takes screenshots on iPhone SE (with the largest text size), a Pro Max and
an iPad Pro, in portrait and landscape (`-GSAMLandscape` in demo mode).

## How it reaches GSAM

The phone talks to the same server as the browser, over Tailscale. John types
the server's `https://` address once on the sign-in screen.

Settings, Another device shows a QR code of `gsam://connect?server=<address>`. It
only fills in the address on the sign-in screen; it never signs anyone in.

Settings, Theme and background, Share your look does the same with
`gsam://look?theme=<name>&colour=<hex>&background=<name>`. It carries nothing else.

## How it signs in

The app uses the sign-in challenge the `gsam` CLI uses (no server change):

1. `POST /api/cli-auth/challenges` returns an approval page and a pending token.
2. The app opens the page in Safari inside the app. John signs in with his
   GSAM login and taps Approve.
3. The app polls `GET /api/cli-auth/challenges/:id?token=…` until approved,
   then saves the token in the **Keychain only**
   (`AfterFirstUnlockThisDeviceOnly`: never synced, never copied to a new phone).
4. The token lasts 30 days. Sign out calls `POST /api/cli-auth/revoke-current`
   and deletes it from the Keychain.

## Messages

The first tab, styled like the website (Montserrat, emerald by day, lime at
night). It lists agent chats and team chats newest first, with search, unread
counts and pull to refresh. New message starts a chat with an agent. A chat
reads like iMessage, checks for replies every 3 seconds while open, and marks
itself read.

| Action        | Route                                                   |
| ------------- | ------------------------------------------------------- |
| List          | `GET /api/companies/:id/agents`, `.../chats`, `.../team-chats` |
| Open a chat   | `GET /api/issues/:chatId/comments`, `POST /api/issues/:chatId/read` |
| First message | `POST /api/companies/:id/chats/:agentId`                 |
| Send          | `POST /api/issues/:chatId/comments` with `{ body, clientRequestId }` |

## What it reads

| Screen    | Route                                                  |
| --------- | ------------------------------------------------------ |
| Account   | `GET /api/cli-auth/me`, `GET /api/companies?scope=accessible` |
| Needs you | `GET /api/companies/:id/attention?sort=decide`         |
| Blocked   | `GET /api/companies/:id/blocked-work`                  |

## Siri

App Shortcuts, ready as soon as the app is installed (no setup in the
Shortcuts app). Apple needs the app name in every phrase.

| Say                                  | Siri does                                             | Routes |
| ------------------------------------ | ----------------------------------------------------- | ------ |
| "GSAM status"                        | Says how many items need you, how many tasks are blocked, and the longest wait | `attention?sort=decide`, `blocked-work` for each company |
| "What needs my approval in GSAM"     | Reads the top three items of the attention feed, most severe first | `attention?sort=decide` for each company |
| "Add a GSAM task"                    | Asks for the title and the company, then creates the task | `POST /api/companies/:id/issues` with `{ "title" }` |
| "What's the news in GSAM"            | The day's headline from Intelligence                  | `GET /api/companies/:id/intelligence/reports` |

The News widget shows the same headline and opens `gsam://intelligence`.

The intents run in the background with the same Keychain token and server
address as the app. With no saved sign-in, Siri says "Open GSAM and sign in
first." The logic is in `GSAM/Siri/SiriCommands.swift` and is tested with a
fake server in `GSAMTests/SiriIntentTests.swift`.

## Build and test

You need a Mac with Xcode 16 or later. CI runs the same on a GitHub macOS
runner (`.github/workflows/ios.yml`).

```sh
cd ios
xcodebuild test -project GSAM.xcodeproj -scheme GSAM \
  -destination 'platform=iOS Simulator,name=iPhone 16'
```

The Xcode project uses folder-synced groups: add a Swift file under `GSAM/` or
`GSAMTests/` and it is part of the build, with no project file edit.

`LiveServerTests` checks the settings pages against a real server and is
skipped unless `TEST_RUNNER_GSAM_TEST_SERVER` names one. Start a throwaway one
with `ios/scripts/live-test-server.sh start`; the script says the rest.

## Share extension

`GSAMShare` adds **GSAM** to the share sheet (Safari, Photos, Files, Notes): pick
an agent (the lead first), add a note, Send. Links and text go as a message in
your chat with that agent; photos (JPEG, 2048 px) and files are uploaded onto
that message. It reads the sign-in from the Keychain group the widgets use.
`ShareCore.swift` and `ShareSheetView.swift` are also compiled into the app,
so the tests cover them and `-GSAMDemo share` shows the sheet.

## Notification service extension

`GSAMNotify` shows an agent's chat message like iMessage: the agent's face and
name, grouped by chat (Apple communication notifications). The server marks
chat pushes `mutable-content` and adds `senderName`, `senderAgentId` and
`senderAvatarUrl`. The extension downloads the gem with the Keychain sign-in
(5 s at most), falls back to initials, and delivers the push unchanged on any
failure. `AgentMessageSender.swift` is also compiled into the app for the tests.
The App ID needs the Communication Notifications capability.

## TestFlight

`.github/workflows/ios-testflight.yml` archives a signed Release build and
uploads it to App Store Connect. Run it from **Actions > iOS TestFlight > Run
workflow**, or push a tag such as `ios-v0.1.0`. The build number is the
workflow's run number; the version is `MARKETING_VERSION` in the project.

Signing is Xcode's cloud-managed automatic signing, driven by an App Store
Connect API key: no certificate or provisioning profile is stored anywhere.
The first run registers the bundle ID and makes the distribution certificate.

### One-time setup (John, about 15 minutes)

1. **Team ID.** [developer.apple.com/account](https://developer.apple.com/account)
   > Membership details. Copy the 10-character Team ID.
2. **App record.** [App Store Connect](https://appstoreconnect.apple.com) > Apps
   > **+** > New App: platform iOS, name `GSAM` (or `GSAM by Greatstone` if the
   name is taken), bundle ID `com.greatstone.gsam`, SKU `gsam-ios`, full
   access. If the bundle ID is not in the list, add it first under
   Certificates, Identifiers & Profiles > Identifiers > **+** > App IDs.
3. **API key.** App Store Connect > Users and Access > Integrations > App Store
   Connect API > Team Keys > **+**. Name `GSAM CI`, access **Admin** (needed to
   make the cloud-managed distribution certificate). Download the `.p8` file
   (Apple lets you download it once) and note the Key ID and the Issuer ID.
4. **GitHub secrets.** This repository > Settings > Secrets and variables >
   Actions > New repository secret, four times:

   | Secret                        | Value                                  |
   | ----------------------------- | -------------------------------------- |
   | `APPLE_TEAM_ID`               | Team ID from step 1                    |
   | `APP_STORE_CONNECT_KEY_ID`    | Key ID from step 3                     |
   | `APP_STORE_CONNECT_ISSUER_ID` | Issuer ID from step 3                  |
   | `APP_STORE_CONNECT_API_KEY`   | the whole text of the `.p8` file       |

5. **Run it.** Actions > iOS TestFlight > Run workflow. When it is green,
   App Store Connect takes 5 to 30 minutes to process the build.
6. **Install.** App Store Connect > the app > TestFlight > Internal Testing >
   **+** a group, add yourself. Install the TestFlight app on the iPhone and
   accept the invite.

The phone reaches GSAM over Tailscale, so the Tailscale app must be signed in
on the iPhone before signing in to GSAM.

The build declares `ITSAppUsesNonExemptEncryption = NO`
(`Config/GSAM-Info.plist`): the app only uses HTTPS through Apple's own
networking, so TestFlight does not ask the export-compliance question.

## Demo mode (screenshots)

Debug builds take `-GSAMDemo <screen>` (`signIn`, `messages`, `chat`, `decisions`, `tasks`, `agents`, `blocked`,
`empty`, `error`, `tour`, `tourLast`, `share`, `desk`, `deskdeliverables`) and show sample data with no server. `tour` shows the
first-run tour; `tourLast` opens it on the last card. `desk` is the Desk tab (once Decisions) with project
chips; `deskdeliverables` opens its Deliverables. `gsam://decisions` and `gsam://decision/<id>` still open Desk. CI uses it for the light
and dark screenshots it uploads as the `ios-screenshots` artifact.

Launch with `xcrun simctl launch --terminate-running-process <udid> com.greatstone.gsam -GSAMDemo today`.
Without that flag, if the app is already running (from Xcode, a simulator
tool's launch, or an earlier `simctl launch`), simctl only brings it to the
front and drops the arguments, so you see the real sign-in screen.

## Rules

- Apple frameworks only. No third-party package without Harbor's licence check.
- No tokens, keys, certificates or provisioning profiles in git. TestFlight
  signing uses the App Store Connect API key in GitHub secrets only.

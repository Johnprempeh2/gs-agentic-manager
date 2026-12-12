# Everest in WhatsApp groups

Everest gets its own WhatsApp number and joins real WhatsApp groups. Each group you link is mirrored with one GSAM group chat:

- What people in the WhatsApp group say appears in the GSAM chat as "Name (WhatsApp)". Everest listens and joins in as it does in any GSAM group, and people can ask an agent by name ("Mica, can you...").
- What GSAM members and agents say in the chat is sent to the WhatsApp group from Everest's number. Everest's own messages go out as they are; other people and agents are named first ("*John*: ...").
- People in the WhatsApp group are guests, outside the company. Agents help them but never act on a guest's word alone to change GSAM, spend money, send anything outside or share internal or client details. A GSAM member in the chat confirms first.
- Only the groups listed in the private config are read. Direct messages and every other group are ignored.

WhatsApp Web is an unofficial route. WhatsApp can ask you to link the number again, and it can restrict numbers that behave like spam. Use a number that is only for Everest, keep it to groups where people know Everest is an assistant, and never use it for cold outreach.

## What you need

- A spare SIM and a phone (or an old phone) with WhatsApp on that number. Set the profile name to Everest and use Everest's picture.
- Node.js 22.5 or later on the machine that runs GSAM (the relay uses `node:sqlite`).
- A GSAM deployment in private mode (the route only exists there).

## Set up on the PC

1. Install the WhatsApp library in its own folder, outside the repository:

   ```sh
   mkdir -p ~/GSAM/whatsapp-groups/bridge ~/GSAM/whatsapp-groups/session
   chmod 700 ~/GSAM/whatsapp-groups/session
   cd ~/GSAM/whatsapp-groups/bridge && npm init -y && npm install @whiskeysockets/baileys qrcode-terminal
   ```

2. Make two keys: `openssl rand -hex 32` twice. One is the ingress key, the other the reply key.

3. Write the relay config, `~/GSAM/whatsapp-groups/relay.json`, mode 0600:

   ```json
   {
     "bot": "447700900111",
     "groups": [],
     "ingressUrl": "http://127.0.0.1:3100/api/private-chat/whatsapp-groups/messages",
     "ingressKey": "<ingress key>",
     "replyKey": "<reply key>",
     "bridgeDirectory": "/home/you/GSAM/whatsapp-groups/bridge",
     "sessionDirectory": "/home/you/GSAM/whatsapp-groups/session",
     "port": 8791
   }
   ```

   `bot` is Everest's number in international digits, without `+`.

4. Link Everest's number: `GSAM_WHATSAPP_GROUPS_RELAY_CONFIG_FILE=~/GSAM/whatsapp-groups/relay.json node scripts/whatsapp-groups-relay.mjs --pair`. On Everest's phone go to WhatsApp, Linked devices, Link a device, and scan the code.

5. Add Everest's number to a WhatsApp group from your own phone, then list its groups: run the same command with `--list-groups`. Each line shows the group id (ending `@g.us`), its name and its size.

6. In GSAM, start a group chat for it (Messages, New message) with yourself and Everest in it. Copy the chat id from the address bar (`/messages/<chat id>`).

7. Write the GSAM config, `~/GSAM/whatsapp-groups/gsam.json`, mode 0600, and point GSAM at it with `GSAM_WHATSAPP_GROUPS_CONFIG_FILE` in the live start script:

   ```json
   {
     "companyId": "<company id>",
     "ownerUserId": "<your GSAM user id>",
     "agentId": "<Everest's agent id>",
     "bot": "447700900111",
     "ingressOrigin": "http://127.0.0.1:3100/",
     "relayOrigin": "http://127.0.0.1:8791/",
     "ingressKey": "<ingress key>",
     "replyKey": "<reply key>",
     "groups": [{ "jid": "1203630...@g.us", "chatId": "<chat id>" }]
   }
   ```

   Add the same group id to `groups` in `relay.json`. `ownerUserId` must be a member of every linked chat: guests' messages run Everest on your behalf.

8. Restart GSAM (a full restart, so it reads the new setting), then start the relay without a flag and keep it running from the autostart script, the same way as the voice service.

9. Test it. Say something in the WhatsApp group, check that it shows in the GSAM chat, then ask "Everest, what's on today?" and check that the answer arrives in WhatsApp.

To link another group, add it to both files and restart both. To unlink one, take it out of both. Messages already in the GSAM chat stay there.

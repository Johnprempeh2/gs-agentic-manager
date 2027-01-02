// node --test scripts/shared-memory/shared-memory.test.mjs
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { claudeTurns, codexTurns, isTrivialTurn } from "./extract.mjs";
import { HANDOFF_FILE_MAX_CHARS, recall, run, syncHandoff, tailnetUrlProblem } from "./gs-memory-sync.mjs";
import { isNeverStoreFile, redact } from "./redact.mjs";

// Fake secrets are built at run time so no secret-shaped literal sits in the repo.
const rep = (char, n) => char.repeat(n);
const mixed = (n) => "aB3dE5gH7jK9mN1pQ2rS4tU6vW8xY0zC".repeat(4).slice(0, n);

describe("redaction before retain: one test per pattern", () => {
  const cases = [
    ["anthropic_key", `key sk-ant-api03-${mixed(40)} here`],
    ["openai_key", `OPENAI sk-proj-${mixed(40)}`],
    ["google_api_key", `AIza${mixed(35)}`],
    ["aws_access_key", `AKIA${rep("Q", 16)}`],
    ["github_token", `ghp_${mixed(36)}`],
    ["github_token", `github_pat_${mixed(30)}_${mixed(40)}`],
    ["gitlab_token", `glpat-${mixed(20)}`],
    ["npm_token", `npm_${mixed(36)}`],
    ["slack_token", `xoxb-${"1234567890"}-${mixed(20)}`],
    ["slack_webhook", `https://hooks.slack.com/services/T000/B000/${mixed(24)}`],
    ["stripe_key", `sk_live_${mixed(24)}`],
    ["stripe_webhook_secret", `whsec_${mixed(32)}`],
    ["hindsight_key", `hsk_${rep("a", 32)}`],
    ["gsam_key", `pcp_${rep("0f", 24)}`],
    ["netlify_token", `nfp_${mixed(40)}`],
    ["tailscale_key", `tskey-auth-${mixed(30)}`],
    ["supabase_key", `sbp_${rep("ab", 20)}`],
    ["huggingface_token", `hf_${mixed(34)}`],
    ["sendgrid_key", `SG.${mixed(22)}.${mixed(43)}`],
    ["jwt", `eyJ${mixed(20)}.eyJ${mixed(20)}.${mixed(20)}`],
    ["private_key", `-----BEGIN OPENSSH PRIVATE KEY-----\n${mixed(60)}\n-----END OPENSSH PRIVATE KEY-----`],
    ["private_key", `-----BEGIN RSA PRIVATE KEY-----\n${mixed(60)}\n(cut off)`],
    ["url_credentials", `postgres://gsam:${mixed(12)}@127.0.0.1:54329/gsam`],
    ["url_credentials", `https://john:${mixed(10)}@example.com/x`],
    ["url_secret", `https://api.example.com/v1?user=1&access_token=${mixed(18)}`],
    ["authorization_header", `curl -H "Authorization: Basic ${mixed(18)}" https://x`],
    ["bearer_token", `use Bearer ${mixed(30)} for the call`],
    ["env_value", `DATABASE_PASSWORD=${mixed(14)}`],
    ["env_value", `export NETLIFY_AUTH_TOKEN="${mixed(20)}"`],
    ["env_value", `SOME_SETTING=plain-value-here`],
    ["secret_value", `{"api_key": "${mixed(18)}"}`],
    ["secret_value", `password: ${mixed(10)}`],
    ["secret_value", `the wifi password is ${mixed(9)}`],
    ["card_number", "card 4111 1111 1111 1111 exp 12/29"],
    ["card_number", "5555-5555-5555-4444"],
    ["phone", "call 07700 900123"],
    ["phone", "Ghana +233 24 123 4567"],
    ["high_entropy_string", `value ${mixed(40)} end`],
  ];
  for (const [type, input] of cases) {
    it(`${type}: ${input.slice(0, 28).replace(/\n/g, " ")}…`, () => {
      const { text, found } = redact(input);
      assert.ok(found.includes(type), `expected ${type} in ${found.join(",")}`);
      assert.match(text, new RegExp(`\\[redacted:${type}\\]`));
      // The secret part is gone.
      for (const piece of [mixed(18), rep("0f", 24), "4111 1111 1111 1111", "900123", "123 4567"]) {
        if (input.includes(piece)) assert.ok(!text.includes(piece), `${piece} leaked`);
      }
    });
  }

  it("keeps ordinary work text, ids and settings", () => {
    const keep = [
      "Commit dd0d80d8a9e6eecf020a0738b7bd0487099abcd1 merged PR #981.",
      "Issue 8483cbd1-ee0b-46fa-a030-20202ba4603f and bfbf8483-5871-4799-8095-0123456789ab",
      "Branch GRE-2668-hindsight-as-one-shared-memory-for-gsam-claude-and-chatgpt",
      "NODE_ENV=production\nPORT=3100\nDEBUG=false",
      "We decided on Better Auth with one organisation_id per client.",
      "Order 1234 5678 9012 3456 was not a card (fails Luhn).",
      "max_tokens: 4096",
    ];
    for (const input of keep) {
      const { text, found } = redact(input);
      assert.equal(text, input, `changed: ${input} -> ${text} (${found})`);
    }
  });

  it("drops code blocks in a turn that mentions a never-store file", () => {
    const input = "Here is pilot01.create-output.txt:\n```\nadmin password hunter2\ntoken abc\n```\nDone.";
    const { text, found } = redact(input);
    assert.ok(found.includes("never_store_file_block"));
    assert.ok(!text.includes("hunter2"));
    assert.ok(text.includes("Done."));
  });

  it("never reads never-store files", () => {
    for (const file of ["pilot01.create-output.txt", "x/.env", ".env.local", "deploy.pem", "my-secrets.md", "id_ed25519", "api-token.txt"]) {
      assert.ok(isNeverStoreFile(file), file);
    }
    for (const file of ["MEMORY.md", "NOW.md", "feedback-pr-flow.md"]) assert.ok(!isNeverStoreFile(file), file);
  });
});

const line = (value) => JSON.stringify(value);

describe("what a session keeps", () => {
  it("Claude Code: John's words and the last answer text, no tools, side chains or injected text", () => {
    const text = [
      line({ type: "user", uuid: "u1", sessionId: "s1", cwd: "/Users/john/gs-clip", gitBranch: "main", timestamp: "2026-10-25T14:00:00Z", message: { role: "user", content: "Which identity system for clients? <system-reminder>noise</system-reminder>" } }),
      line({ type: "assistant", uuid: "a1", message: { id: "m1", role: "assistant", content: [{ type: "text", text: "Let me look." }, { type: "tool_use", name: "Read", input: {} }] } }),
      line({ type: "user", uuid: "r1", message: { role: "user", content: [{ type: "tool_result", content: "file text" }] } }),
      line({ type: "assistant", uuid: "side", isSidechain: true, message: { id: "mx", role: "assistant", content: [{ type: "text", text: "subagent talk" }] } }),
      line({ type: "assistant", uuid: "a2", timestamp: "2026-10-25T14:03:00Z", message: { id: "m2", role: "assistant", content: [{ type: "text", text: "Decision: Better Auth, one organisation_id per client." }] } }),
      line({ type: "user", uuid: "meta", isMeta: true, message: { role: "user", content: "<command-name>/clear</command-name>" } }),
      line({ type: "user", uuid: "u2", timestamp: "2026-10-25T15:00:00Z", message: { role: "user", content: "yes" } }),
      '{"half": ',
    ].join("\n");
    const turns = claudeTurns(text);
    assert.equal(turns.length, 2);
    assert.equal(turns[0].user, "Which identity system for clients?");
    assert.equal(turns[0].answer, "Decision: Better Auth, one organisation_id per client.");
    assert.equal(turns[0].complete, true);
    assert.equal(turns[1].complete, false); // still open until the file is idle
    assert.equal(claudeTurns(text, { idle: true })[1].complete, true);
    assert.ok(!JSON.stringify(turns).includes("subagent talk"));
    assert.ok(!JSON.stringify(turns).includes("file text"));
  });

  it("Codex (current format): user_message events and task_complete's final answer", () => {
    const text = [
      line({ timestamp: "2026-10-26T09:00:00Z", type: "session_meta", payload: { id: "rollout-7", cwd: "/Users/john/gs-clip" } }),
      line({ timestamp: "2026-10-26T09:00:01Z", type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "<environment_context>cwd</environment_context>" }] } }),
      line({ timestamp: "2026-10-26T09:00:02Z", type: "event_msg", payload: { type: "user_message", message: "Fix the payment report shape." } }),
      line({ timestamp: "2026-10-26T09:01:00Z", type: "response_item", payload: { type: "function_call", name: "shell", arguments: "{}" } }),
      line({ timestamp: "2026-10-26T09:02:00Z", type: "event_msg", payload: { type: "agent_message", message: "Working on it" } }),
      line({ timestamp: "2026-10-26T09:05:00Z", type: "event_msg", payload: { type: "task_complete", last_agent_message: "Fixed the payment report and opened PR 981." } }),
      line({ timestamp: "2026-10-26T09:06:00Z", type: "event_msg", payload: { type: "agent_message", message: "late chatter" } }),
    ].join("\n");
    const turns = codexTurns(text, { idle: true });
    assert.equal(turns.length, 1);
    assert.equal(turns[0].sessionId, "rollout-7");
    assert.equal(turns[0].user, "Fix the payment report shape.");
    assert.equal(turns[0].answer, "Fixed the payment report and opened PR 981.");
  });

  it("Codex (older format): bare message items", () => {
    const text = [
      line({ id: "old-1", timestamp: "2026-09-01T10:00:00Z", instructions: "" }),
      line({ type: "message", role: "user", content: [{ type: "input_text", text: "Summarise the Acme brief." }] }),
      line({ type: "message", role: "assistant", content: [{ type: "output_text", text: "Acme wants a 5-slide pre-read before 9 Nov." }] }),
    ].join("\n");
    const turns = codexTurns(text, { idle: true });
    assert.deepEqual(turns.map((turn) => [turn.user, turn.answer]), [["Summarise the Acme brief.", "Acme wants a 5-slide pre-read before 9 Nov."]]);
  });

  it("skips trivial turns but keeps a short go-ahead with a real answer", () => {
    assert.equal(isTrivialTurn({ user: "yes", answer: "Done." }), true);
    assert.equal(isTrivialTurn({ user: "ok", answer: "" }), true);
    assert.equal(isTrivialTurn({ user: "continue", answer: "x".repeat(300) }), false);
    assert.equal(isTrivialTurn({ user: "Use Better Auth for client identity", answer: "Agreed." }), false);
  });
});

describe("the Mac sync run", () => {
  function sandbox() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "gs-memory-sync-"));
    const dirs = {
      home: path.join(root, "conf"),
      memory: path.join(root, "memory"),
      claude: path.join(root, "claude"),
      codex: path.join(root, "codex"),
    };
    for (const dir of Object.values(dirs)) fs.mkdirSync(dir, { recursive: true });
    fs.mkdirSync(path.join(dirs.claude, "proj"), { recursive: true });
    fs.writeFileSync(
      path.join(dirs.home, "config.json"),
      JSON.stringify({
        gsamUrl: "https://gsam.example.ts.net:3100",
        companyId: "company-1",
        tokens: { claude_code: "env:T_CLAUDE", codex: "env:T_CODEX" },
        memoryDir: dirs.memory,
        claudeProjectsDir: dirs.claude,
        codexSessionsDir: dirs.codex,
        backfillDays: 14,
        maxEntriesPerRun: 40,
        dailyCap: 250,
      }),
    );
    const env = { GS_MEMORY_SYNC_HOME: dirs.home, T_CLAUDE: "claude-token", T_CODEX: "codex-token" };
    // A fake GSAM: remembers source id → content like the server does, and can cap.
    const server = { calls: [], live: new Map(), cap: Infinity, used: 0, handoffCalls: [], handoff: { revision: 0, markdown: "" } };
    const send = async (_config, token, route, body) => {
      if (route.startsWith("/handoff")) {
        server.handoffCalls.push({ token, route, body });
        return { ...server.handoff, conflicts: [] };
      }
      server.calls.push({ token, route, body });
      const entries = body.entries.map((entry) => {
        if (server.live.get(entry.sourceId) === entry.content) return { sourceId: entry.sourceId, outcome: "unchanged", recordId: "r" };
        if (server.used >= server.cap) return { sourceId: entry.sourceId, outcome: "capped", recordId: null };
        const outcome = server.live.has(entry.sourceId) ? "revised" : "added";
        server.live.set(entry.sourceId, entry.content);
        server.used += 1;
        return { sourceId: entry.sourceId, outcome, recordId: "r" };
      });
      return { entries, usedToday: server.used, dailyCap: server.cap, capReached: server.used >= server.cap };
    };
    const cleanup = () => fs.rmSync(root, { recursive: true, force: true });
    return { dirs, env, server, send, cleanup };
  }

  const claudeTurn = (n, at) => [
    line({ type: "user", uuid: `u${n}`, sessionId: "s1", cwd: "/w/gs-clip", timestamp: at, message: { role: "user", content: `Question ${n}: what should we do about item ${n}?` } }),
    line({ type: "assistant", uuid: `a${n}`, timestamp: at, message: { id: `m${n}`, role: "assistant", content: [{ type: "text", text: `Answer ${n}: we decided to handle item ${n} this week.` }] } }),
  ].join("\n");

  it("sends new turns and changed memory files once, resumes after a cap, and never sends never-store files", async () => {
    const { dirs, env, server, send, cleanup } = sandbox();
    try {
      const now = Date.parse("2026-10-26T12:00:00Z");
      const session = path.join(dirs.claude, "proj", "s1.jsonl");
      fs.writeFileSync(session, `${claudeTurn(1, "2026-10-25T10:00:00Z")}\n${claudeTurn(2, "2026-10-25T10:05:00Z")}\n`);
      fs.utimesSync(session, new Date(now - 3_600_000), new Date(now - 3_600_000));
      fs.writeFileSync(path.join(dirs.memory, "project_acme.md"), "---\ndescription: Acme\n---\nAcme first. token: abcdefghijk");
      fs.writeFileSync(path.join(dirs.memory, "pilot01.create-output.txt"), "admin password");
      const codexDir = path.join(dirs.codex, "2026", "10", "26");
      fs.mkdirSync(codexDir, { recursive: true });
      const rollout = path.join(codexDir, "rollout-1.jsonl");
      fs.writeFileSync(rollout, [
        line({ timestamp: "2026-10-26T09:00:00Z", type: "session_meta", payload: { id: "rollout-1" } }),
        line({ timestamp: "2026-10-26T09:00:02Z", type: "event_msg", payload: { type: "user_message", message: "Fix the payment report shape please." } }),
        line({ timestamp: "2026-10-26T09:05:00Z", type: "event_msg", payload: { type: "task_complete", last_agent_message: "Fixed the payment report and opened PR 981." } }),
      ].join("\n"));
      fs.utimesSync(rollout, new Date(now - 7_200_000), new Date(now - 7_200_000));

      const first = await run({ env, now, send, log: () => {} });
      assert.equal(first.added, 3);
      const sent = server.calls.flatMap((call) => call.body.entries);
      assert.deepEqual(sent.map((entry) => entry.source).sort(), ["claude_code", "codex", "memory_file"]);
      // Each app's entries go with its own token.
      assert.ok(server.calls.every((call) => (call.body.entries[0].source === "codex" ? call.token === "codex-token" : call.token === "claude-token")));
      const all = JSON.stringify(sent);
      assert.ok(!all.includes("abcdefghijk"), "memory file secret redacted");
      assert.ok(!all.includes("admin password"), "never-store file not sent");
      assert.match(all, /Question 1[\s\S]*Answer 2/);

      // Nothing new: nothing sent.
      server.calls.length = 0;
      await run({ env, now: now + 60_000, send, log: () => {} });
      assert.equal(server.calls.length, 0);

      // One more turn and a capped server: the turn waits, then goes the next day.
      fs.appendFileSync(session, `${claudeTurn(3, "2026-10-26T11:00:00Z")}\n`);
      fs.utimesSync(session, new Date(now), new Date(now));
      server.cap = server.used;
      const capped = await run({ env, now: now + 20 * 60_000, send, log: () => {} });
      assert.equal(capped.capped, 1);
      server.cap = Infinity;
      server.calls.length = 0;
      const resumed = await run({ env, now: now + 86_400_000, send, log: () => {} });
      assert.equal(resumed.added, 1);
      assert.match(JSON.stringify(server.calls), /Question 3/);
      assert.doesNotMatch(JSON.stringify(server.calls), /Question 1:/);

      // A changed memory file is sent again under the same source id.
      fs.writeFileSync(path.join(dirs.memory, "project_acme.md"), "Acme interview on 9 Nov.");
      server.calls.length = 0;
      const changed = await run({ env, now: now + 86_400_000 + 60_000, send, log: () => {} });
      assert.equal(changed.revised, 1);
      assert.equal(server.calls[0].body.entries[0].sourceId, "memory:project_acme.md");
    } finally {
      cleanup();
    }
  });

  it("mirrors the handoff to NOW.md, keeps NOW.md as the fallback while GSAM is down, and sends offline edits back", async () => {
    const { dirs, env, server, send, cleanup } = sandbox();
    const nowFile = path.join(dirs.memory, "NOW.md");
    const down = async () => {
      throw new Error("fetch failed: connect ECONNREFUSED");
    };
    try {
      // GSAM has a handoff and there is no NOW.md yet: the run writes it.
      server.handoff = { revision: 2, markdown: "# NOW: where we left off\n\n## Focus\n<!-- by ChatGPT · 2026-10-26T09:00:00.000Z -->\nShared memory first.\n" };
      const first = await run({ env, send, log: () => {} });
      assert.equal(first.handoff.written, true);
      assert.equal(fs.readFileSync(nowFile, "utf8"), server.handoff.markdown);
      // NOW.md is the handoff's mirror, never a memory-file entry.
      assert.ok(!server.calls.some((call) => JSON.stringify(call.body).includes("Shared memory first")));

      // GSAM (or the PC) is down. Claude edits NOW.md by hand; the run leaves it alone.
      const edited = server.handoff.markdown.replace("Shared memory first.", "Acme call first. key sk-ant-api03-" + mixed(40));
      fs.writeFileSync(nowFile, edited);
      const offline = await run({ env, send: down, log: () => {} });
      assert.equal(offline.handoff.offline, true);
      assert.equal(fs.readFileSync(nowFile, "utf8"), edited, "the fallback file keeps the offline edit");

      // GSAM is back: the edit goes back with the revision this Mac last wrote, redacted, and GSAM's answer is written.
      server.handoff = { revision: 3, markdown: "# NOW: where we left off\n\n## Focus\n<!-- by NOW.md edit · 2026-10-26T10:00:00.000Z -->\nAcme call first. key [redacted]\n" };
      server.handoffCalls.length = 0;
      const back = await run({ env, send, log: () => {} });
      assert.equal(server.handoffCalls.length, 1);
      const call = server.handoffCalls[0];
      assert.equal(call.route, "/handoff/file");
      assert.equal(call.body.baseRevision, 2);
      assert.match(call.body.text, /Acme call first/);
      assert.ok(!call.body.text.includes("sk-ant-api03"), "secrets never leave the Mac");
      assert.ok(call.body.fileChangedAt);
      assert.equal(back.handoff.sentBack, true);
      assert.equal(fs.readFileSync(nowFile, "utf8"), server.handoff.markdown);

      // Nothing changed here, GSAM moved on (an update from Codex): the run reads it and rewrites NOW.md.
      server.handoff = { revision: 4, markdown: `${server.handoff.markdown}\n## Live threads\n- GRE-2668 Shared memory | state: in review\n` };
      server.handoffCalls.length = 0;
      await run({ env, send, log: () => {} });
      assert.deepEqual(server.handoffCalls.map((entry) => entry.route), ["/handoff"]);
      assert.match(fs.readFileSync(nowFile, "utf8"), /GRE-2668 Shared memory/);
      const state = JSON.parse(fs.readFileSync(path.join(dirs.home, "state.json"), "utf8"));
      assert.equal(state.handoff.revision, 4);
    } finally {
      cleanup();
    }
  });

  it("does not overwrite NOW.md that a tool changed while the sync was out", async () => {
    const { dirs, cleanup } = sandbox();
    const nowFile = path.join(dirs.memory, "NOW.md");
    try {
      fs.writeFileSync(nowFile, "# NOW\n\nold\n");
      const state = { handoff: { revision: 1, hash: "x" } };
      const config = { memoryDir: dirs.memory };
      const send = async () => {
        // A tool writes while the call is out.
        fs.writeFileSync(nowFile, "# NOW\n\nbrand new edit\n");
        fs.utimesSync(nowFile, new Date(Date.now() + 5_000), new Date(Date.now() + 5_000));
        return { revision: 2, markdown: "# NOW from GSAM\n", conflicts: [] };
      };
      const result = await syncHandoff({ config, token: "t", state, send });
      assert.equal(result.written, false);
      assert.equal(fs.readFileSync(nowFile, "utf8"), "# NOW\n\nbrand new edit\n");
      assert.equal(state.handoff.revision, 2);
    } finally {
      cleanup();
    }
  });

  describe("a handoff note that GSAM refuses", () => {
    const HALF_HOUR = 30 * 60_000;
    const DAY = 86_400_000;
    const start = Date.parse("2026-10-26T12:00:00Z");
    const note = (words) => `# NOW: where we left off\n\n## Focus\n${words}\n`;

    /** The real HTTP path: a local GSAM that answers what `answer` says and echoes the note in every error. */
    async function refusing(work) {
      const { dirs, env, cleanup } = sandbox();
      const gsam = { answer: { status: 200 }, calls: [] };
      const server = http.createServer((req, res) => {
        const chunks = [];
        req.on("data", (chunk) => chunks.push(chunk));
        req.on("end", () => {
          const route = req.url.split("/memory")[1];
          const body = chunks.length > 0 ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : null;
          gsam.calls.push({ route, body });
          const { status, details, raw } = gsam.answer;
          if (raw) return res.end(raw);
          if (status === 200) res.end(JSON.stringify({ revision: 7, markdown: body?.text ?? note("GSAM's own copy."), conflicts: [] }));
          else res.writeHead(status).end(JSON.stringify({ error: `No: ${body?.text}`, details }));
        });
      });
      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
      const configFile = path.join(dirs.home, "config.json");
      const gsamUrl = `http://127.0.0.1:${server.address().port}`;
      fs.writeFileSync(configFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(configFile, "utf8")), gsamUrl }));
      const nowFile = path.join(dirs.memory, "NOW.md");
      const logs = [];
      const notifications = [];
      const sync = async (now) => {
        gsam.calls.length = 0;
        logs.length = 0;
        const summary = await run({ env, now, log: (text) => logs.push(text), notify: (text) => notifications.push(text) });
        return { routes: gsam.calls.map((call) => call.route), handoff: summary.handoff };
      };
      const stateText = () => fs.readFileSync(path.join(dirs.home, "state.json"), "utf8");
      const status = async () => {
        const script = fileURLToPath(new URL("./gs-memory-sync.mjs", import.meta.url));
        const { stdout } = await promisify(execFile)(process.execPath, [script, "status"], { env: { ...process.env, ...env } });
        return JSON.parse(stdout);
      };
      try {
        await work({ gsam, nowFile, sync, logs, notifications, stateText, status });
      } finally {
        await new Promise((resolve) => server.close(resolve));
        cleanup();
      }
    }

    for (const refusal of [
      { status: 400, details: [{ code: "too_big", path: ["text"] }], name: "too_big" },
      { status: 422, details: { matchedTypes: ["phone"] }, name: "phone" },
    ]) {
      it(`${refusal.status}: sends the text once, then again only when it changes or a day has passed`, async () => {
        await refusing(async ({ gsam, nowFile, sync, logs, stateText, status }) => {
          gsam.answer = refusal;
          const first = note("Zebra plan first.");
          fs.writeFileSync(nowFile, first);
          const one = await sync(start);
          assert.deepEqual(one.routes, ["/handoff/file"]);
          assert.equal(one.handoff.sentBack, false);

          // The same text: no send, and no read of GSAM's handoff over it.
          const noteFree = () => assert.doesNotMatch(logs.join("\n") + stateText(), /Zebra/);
          noteFree();
          for (const at of [start + HALF_HOUR, start + DAY - 1]) {
            const two = await sync(at);
            assert.deepEqual(two.routes, []);
            assert.equal(two.handoff.sentBack, false);
            assert.equal(fs.readFileSync(nowFile, "utf8"), first);
            noteFree();
          }
          assert.equal((await status()).handoff.problem, `GSAM answered ${refusal.status} on /handoff/file (${refusal.name})`);

          // A day later the same text is tried once more, and the day starts again.
          assert.deepEqual((await sync(start + DAY)).routes, ["/handoff/file"]);
          assert.deepEqual((await sync(start + DAY + HALF_HOUR)).routes, []);

          // A changed file goes at once; an accepted one clears the refusal.
          fs.writeFileSync(nowFile, note("Zebra plan second."));
          gsam.answer = { status: 200 };
          const changed = await sync(start + DAY + 2 * HALF_HOUR);
          assert.deepEqual(changed.routes, ["/handoff/file"]);
          assert.match(gsam.calls[0].body.text, /Zebra plan second/);
          assert.equal(changed.handoff.sentBack, true);
          assert.equal(JSON.parse(stateText()).handoff.refused, undefined);
          assert.equal((await status()).handoff.problem, null);
        });
      });
    }

    it("the daily retry gets the note through once the server takes it", async () => {
      await refusing(async ({ gsam, nowFile, sync }) => {
        gsam.answer = { status: 422 };
        fs.writeFileSync(nowFile, note("Zebra plan."));
        await sync(start);
        gsam.answer = { status: 200 };
        assert.deepEqual((await sync(start + HALF_HOUR)).routes, []);
        const retried = await sync(start + DAY);
        assert.deepEqual(retried.routes, ["/handoff/file"]);
        assert.equal(retried.handoff.sentBack, true);
      });
    });

    for (const status of [401, 403, 408, 409, 429, 500, 503]) {
      it(`${status} is not a refusal of the file: the next run sends it again`, async () => {
        await refusing(async ({ gsam, nowFile, sync, logs, stateText }) => {
          gsam.answer = { status };
          fs.writeFileSync(nowFile, note("Zebra plan."));
          assert.deepEqual((await sync(start)).routes, ["/handoff/file"]);
          assert.deepEqual((await sync(start + HALF_HOUR)).routes, ["/handoff/file"]);
          assert.equal(fs.readFileSync(nowFile, "utf8"), note("Zebra plan."));
          assert.doesNotMatch(logs.join("\n") + stateText(), /Zebra/);
        });
      });
    }

    it("an answer that is not JSON is retried, and its text is not logged", async () => {
      await refusing(async ({ gsam, nowFile, sync, logs, stateText }) => {
        gsam.answer = { status: 200, raw: "Zebra" };
        fs.writeFileSync(nowFile, note("Zebra plan."));
        for (const at of [start, start + HALF_HOUR]) {
          assert.deepEqual((await sync(at)).routes, ["/handoff/file"]);
          assert.doesNotMatch(logs.join("\n") + stateText(), /Zebra/);
        }
      });
    });

    it("a network error is not a refusal of the file", async () => {
      await refusing(async ({ nowFile, sync }) => {
        fs.writeFileSync(nowFile, note("Zebra plan."));
        const state = {};
        const config = { memoryDir: path.dirname(nowFile) };
        let sends = 0;
        const send = async () => {
          sends += 1;
          throw new Error("fetch failed");
        };
        for (const now of [start, start + HALF_HOUR]) {
          assert.equal((await syncHandoff({ config, token: "t", state, send, now })).offline, true);
        }
        assert.equal(sends, 2);
        assert.deepEqual((await sync(start + 2 * HALF_HOUR)).routes, ["/handoff/file"]);
      });
    });

    it("does not send text over the limit: one log line a run, one notification a day, NOW.md unchanged", async () => {
      await refusing(async ({ nowFile, sync, logs, notifications, stateText, status }) => {
        const atLimit = note("Zebra ").padEnd(HANDOFF_FILE_MAX_CHARS, "z ");
        const tooLong = `${atLimit}z`;
        const reason = `NOW.md is too long: ${HANDOFF_FILE_MAX_CHARS + 1} characters, the limit is ${HANDOFF_FILE_MAX_CHARS}`;
        fs.writeFileSync(nowFile, tooLong);
        for (const at of [start, start + HALF_HOUR]) {
          const result = await sync(at);
          assert.deepEqual(result.routes, []);
          assert.equal(result.handoff.sentBack, false);
          assert.equal(logs.filter((text) => text.includes(reason)).length, 1);
          assert.equal(fs.readFileSync(nowFile, "utf8"), tooLong);
        }
        assert.equal(notifications.length, 1);
        assert.match(notifications[0], /60001 characters, the limit is 60000/);
        assert.equal((await status()).handoff.problem, reason);
        assert.doesNotMatch(logs.join("\n") + notifications.join("\n") + stateText(), /Zebra/);

        // Exactly at the limit it goes. Too long again the same day: no second notification.
        fs.writeFileSync(nowFile, atLimit);
        assert.deepEqual((await sync(start + 2 * HALF_HOUR)).routes, ["/handoff/file"]);
        assert.equal((await status()).handoff.problem, null);
        fs.writeFileSync(nowFile, tooLong);
        await sync(start + 3 * HALF_HOUR);
        assert.equal(notifications.length, 1);
        await sync(start + DAY);
        assert.equal(notifications.length, 2);
      });
    });

    it("uses the server's limit", () => {
      const shared = fs.readFileSync(new URL("../../packages/shared/src/memory-handoff.ts", import.meta.url), "utf8");
      const limit = /HANDOFF_FILE_MAX_CHARS = ([\d_]+);/.exec(shared)[1];
      assert.equal(HANDOFF_FILE_MAX_CHARS, Number(limit.replaceAll("_", "")));
    });
  });

  it("dry run counts and sends nothing", async () => {
    const { dirs, env, server, send, cleanup } = sandbox();
    try {
      fs.writeFileSync(path.join(dirs.memory, "MEMORY.md"), "Index of memories, long enough to keep.");
      const summary = await run({ env, dryRun: true, send, log: () => {} });
      assert.equal(summary.sent, 1);
      assert.equal(server.calls.length, 0);
      assert.ok(!fs.existsSync(path.join(dirs.home, "state.json")));
    } finally {
      cleanup();
    }
  });

  it("sends memory files before the session backlog", async () => {
    const { dirs, env, server, send, cleanup } = sandbox();
    try {
      const now = Date.parse("2026-10-26T12:00:00Z");
      const session = path.join(dirs.claude, "proj", "s1.jsonl");
      fs.writeFileSync(session, `${claudeTurn(1, "2026-10-25T10:00:00Z")}\n${claudeTurn(2, "2026-10-25T10:05:00Z")}\n${claudeTurn(3, "2026-10-25T10:10:00Z")}\n`);
      fs.utimesSync(session, new Date(now - 3_600_000), new Date(now - 3_600_000));
      fs.writeFileSync(path.join(dirs.memory, "decision_client_identity.md"), "Client identity decision of 25 Oct, long enough to keep.");
      // A run budget of 2 against 3 session turns: before the fix the memory file was never reached.
      const configFile = path.join(dirs.home, "config.json");
      fs.writeFileSync(configFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(configFile, "utf8")), maxEntriesPerRun: 2 }));
      await run({ env, now, send, log: () => {} });
      const sent = server.calls.flatMap((call) => call.body.entries);
      assert.deepEqual(sent.map((entry) => entry.source), ["memory_file", "claude_code"]);
    } finally {
      cleanup();
    }
  });

  it("recall searches the person scope only", async () => {
    const calls = [];
    const send = async (_config, token, route, body) => {
      calls.push({ token, route, body });
      if (route === "/scopes") return [{ id: "org-1", kind: "organization" }, { id: "john-1", kind: "person" }];
      return { available: true, results: [] };
    };
    await recall({ config: {}, token: "claude-token", query: "client identity", send });
    assert.deepEqual(calls.map((call) => call.route), ["/scopes", "/recall"]);
    assert.equal(calls[0].body, undefined, "scopes is a GET");
    assert.deepEqual(calls[1].body, { query: "client identity", limit: 8, scopeIds: ["john-1"] });
    await assert.rejects(recall({ config: {}, token: "t", query: "x", send: async () => [{ id: "org-1", kind: "organization" }] }), /no person scope/);
  });

  it("only talks to the tailnet", () => {
    assert.equal(tailnetUrlProblem("https://gsam.tail0000.ts.net:3100"), null);
    assert.equal(tailnetUrlProblem("http://100.101.1.2:3100"), null);
    assert.equal(tailnetUrlProblem("http://localhost:3100"), null);
    assert.match(tailnetUrlProblem("https://gsam.tail0000.ts.net"), /Funnel/);
    assert.match(tailnetUrlProblem("https://gsam.example.com"), /tailnet/);
    assert.match(tailnetUrlProblem("http://8.8.8.8:3100"), /tailnet/);
  });
});

import { describe, expect, it } from "vitest";
import { brainArgs, brainEnv, parseBrainLine } from "./brain.js";
import { FOLLOW_UP_PROMPT, VoiceAnswerLedger, VoiceCallManager, followUpText, unplayedAnswersComment, resolveVoiceCallSettings, speechClientFor, transcriptMarkdown, voiceCallReadiness, voiceCallSystemPrompt } from "./calls.js";
import { SentenceChunker, createLocalSpeechClient, createOpenAiSpeechClient, speakable } from "./speech.js";
import { runVoiceTool, type VoiceToolContext } from "./tools.js";
import { applyCorrections, brainTurnText, composeVocabulary, sttPromptFor, vocabularyPrompt, withCorrection } from "./vocabulary.js";

describe("voice call brain", () => {
  it("runs Claude Code persistently with only the call's tools", () => {
    const args = brainArgs(
      { command: "claude", model: "haiku", systemPrompt: "hi", mcpUrl: "http://x/mcp", mcpToken: "t" },
      "/tmp/mcp.json",
    );
    expect(args).toEqual(expect.arrayContaining(["--input-format", "stream-json", "--include-partial-messages", "--strict-mcp-config"]));
    expect(args[args.indexOf("--allowedTools") + 1]).toBe("mcp__gsam_call");
    expect(args[args.indexOf("--model") + 1]).toBe("haiku");
  });

  it("never passes an API key, so calls stay on the subscription", () => {
    const env = brainEnv({ env: { ANTHROPIC_API_KEY: "sk", ANTHROPIC_AUTH_TOKEN: "x", HOME: "/h" } });
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(env.ANTHROPIC_AUTH_TOKEN).toBeUndefined();
    expect(env.HOME).toBe("/h");
    expect(brainEnv({ env: { ANTHROPIC_API_KEY: "sk" }, allowApiKey: true }).ANTHROPIC_API_KEY).toBe("sk");
  });

  it("reads text deltas, tool starts and the end of a turn", () => {
    expect(parseBrainLine(JSON.stringify({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "Sure" } } })))
      .toEqual([{ type: "text", delta: "Sure" }]);
    expect(parseBrainLine(JSON.stringify({ type: "stream_event", event: { type: "content_block_start", content_block: { type: "tool_use", name: "mcp__gsam_call__list_tasks" } } })))
      .toEqual([{ type: "tool", name: "mcp__gsam_call__list_tasks" }]);
    expect(parseBrainLine(JSON.stringify({ type: "result", subtype: "success", result: "Done." })))
      .toEqual([{ type: "done", text: "Done.", isError: false }]);
    expect(parseBrainLine("not json")).toEqual([]);
    expect(parseBrainLine(JSON.stringify({ type: "assistant", message: {} }))).toEqual([]);
  });
});

describe("speaking", () => {
  it("releases whole sentences as soon as they end", () => {
    const chunker = new SentenceChunker();
    expect(chunker.push("Sure, let me ")).toEqual([]);
    expect(chunker.push("look. You have 3.5")).toEqual(["Sure, let me look."]);
    expect(chunker.push(" tasks open! And")).toEqual(["You have 3.5 tasks open!"]);
    expect(chunker.flush()).toEqual(["And"]);
  });

  it("strips markdown and links before speaking", () => {
    expect(speakable("**Two** tasks: see [GRE-1](https://x.y/z) and `code`")).toBe("Two tasks: see GRE-1 and code");
    expect(speakable("- one\n- two")).toBe("one two");
  });
});

describe("settings and prompt", () => {
  it("defaults to the fast model and the local voice service", () => {
    const settings = resolveVoiceCallSettings({});
    expect(settings.brainModel).toBe("haiku");
    expect(settings.speech).toBe("local");
    expect(settings.speechUrl).toBe("http://127.0.0.1:8890");
    expect(settings.operatorOff).toBe(false);
    expect(resolveVoiceCallSettings({ GSAM_VOICE_CALLS: "off" }).operatorOff).toBe(true);
    expect(resolveVoiceCallSettings({ GSAM_VOICE_MAX_MINUTES: "999" }).maxMinutes).toBe(120);
  });

  it("lets the owner's Settings choice win over the server default", () => {
    const settings = resolveVoiceCallSettings(
      { GSAM_VOICE_SPEECH: "local", GSAM_VOICE_BRAIN_MODEL: "haiku" },
      { speech: "openai", brainModel: "sonnet", voice: "cedar", maxMinutes: 10 },
    );
    expect(settings).toMatchObject({ speech: "openai", brainModel: "sonnet", voice: "cedar", maxMinutes: 10 });
  });

  it("explains why calls are unavailable", async () => {
    expect(await voiceCallReadiness(resolveVoiceCallSettings({ GSAM_VOICE_CALLS: "off" }), null)).toMatchObject({ ok: false });
    const hosted = resolveVoiceCallSettings({}, { speech: "openai" });
    expect(speechClientFor(hosted)).toBeNull();
    expect((await voiceCallReadiness(hosted, null)).detail).toContain("GSAM_VOICE_OPENAI_API_KEY");
    expect(speechClientFor(resolveVoiceCallSettings({ GSAM_VOICE_OPENAI_API_KEY: "k" }, { speech: "openai" }))?.provider).toBe("openai");
    expect(speechClientFor(resolveVoiceCallSettings({}, { speech: "off" }))).toBeNull();
  });

  it("speaks as the agent to the named person", () => {
    const prompt = voiceCallSystemPrompt({ agentName: "Everest", agentTitle: "CEO", companyName: "Greatstone", userName: "John", now: new Date("2026-12-07T09:00:00Z") });
    expect(prompt).toContain("You are Everest, CEO at Greatstone");
    expect(prompt).toContain("with John");
    expect(prompt).toContain("hand_to_agent");
    expect(prompt).toContain("calm, confident chief of staff");
    expect(prompt).toMatch(/what they need to decide, what is waiting on them.*call waiting_on_me/);
    expect(prompt).toMatch(/news on a client or subject, call latest_news first\. Say the date of each fact.*Never offer a closed task/);
    expect(prompt).not.toMatch(/[–—]/);
  });

  it("writes the transcript for the chat", () => {
    const md = transcriptMarkdown(
      {
        agentName: "Everest",
        startedAt: new Date("2026-12-07T09:00:00Z"),
        transcript: [
          { who: "person", text: "What's blocked?", at: new Date() },
          { who: "agent", text: "Two tasks.", at: new Date() },
        ],
      },
      new Date("2026-12-07T09:04:00Z"),
    );
    expect(md).toContain("# Voice call with Everest");
    expect(md).toContain("about 4 min");
    expect(md).toContain("**You:** What's blocked?");
    expect(md).toContain("**Everest:** Two tasks.");
  });
});

describe("call tools", () => {
  const bodies: Array<{ body: string; clientRequestId?: string }> = [];
  function ctx(routes: Record<string, unknown>, calls: string[] = []): VoiceToolContext {
    return {
      baseUrl: "http://gsam",
      token: "key",
      companyId: "c1",
      agentId: "a1",
      agentName: "Everest",
      fetchImpl: async (input, init) => {
        const url = String(input).replace("http://gsam/api", "");
        calls.push(`${init?.method ?? "GET"} ${url}`);
        if (url.endsWith("/comments")) bodies.push(JSON.parse(String(init?.body)));
        expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer key");
        const key = Object.keys(routes).find((prefix) => url.startsWith(prefix));
        if (!key) return new Response(JSON.stringify({ error: "nope" }), { status: 404 });
        return new Response(JSON.stringify(routes[key]), { status: 200 });
      },
    };
  }

  it("lists tasks for a named agent", async () => {
    const calls: string[] = [];
    const result = await runVoiceTool(
      "list_tasks",
      { status: "blocked", agentName: "mica" },
      ctx(
        {
          "/companies/c1/agents": [{ id: "a2", name: "Mica", title: "Design lead", status: "idle" }],
          "/companies/c1/issues": [{ identifier: "GRE-9", title: "Hero", status: "blocked", priority: "high", assigneeAgentId: "a2", updatedAt: "x" }],
        },
        calls,
      ),
    );
    expect(result.isError).toBe(false);
    expect(JSON.parse(result.text)).toEqual([expect.objectContaining({ key: "GRE-9", owner: "Mica", status: "blocked" })]);
    expect(calls.find((call) => call.includes("/issues?"))).toContain("assigneeAgentId=a2");
    expect(calls.find((call) => call.includes("/issues?"))).toContain("status=blocked");
  });

  it("hands work to the agent's chat as the caller", async () => {
    const calls: string[] = [];
    let handed: string | null = null;
    const context = ctx({ "/companies/c1/chats/a1": { id: "chat1" }, "/issues/chat1/comments": { id: "m1" } }, calls);
    context.onHandOff = (id) => (handed = id);
    const result = await runVoiceTool("hand_to_agent", { brief: "Draft the Acme follow-up" }, context);
    expect(result.isError).toBe(false);
    expect(calls).toEqual(["POST /companies/c1/chats/a1", "POST /issues/chat1/comments"]);
    // Chat messages need a clientRequestId, or the chat refuses them.
    expect(bodies.at(-1)?.clientRequestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(handed).toBe("chat1");
  });

  it("shows links and approval cards in the chat while talking", async () => {
    const shown: Array<{ body: string; approvalId?: string }> = [];
    const context = ctx({});
    context.onShowInChat = async (message) => { shown.push(message); };
    const approvalId = "11111111-2222-3333-4444-555555555555";
    const result = await runVoiceTool("show_in_chat", {
      message: "Here is the Northwind proposal.",
      links: [
        { title: "Proposal", link: "/GRE/issues/GRE-12" },
        { title: "Site", link: "https://greatstoneint.com/x" },
        { title: "Bad", link: "javascript:alert(1)" },
        { title: "Also bad", link: "//evil.example" },
      ],
      approvalId,
    }, context);
    expect(result.isError).toBe(false);
    expect(shown).toEqual([{ body: "Here is the Northwind proposal.\n\n- [Proposal](/GRE/issues/GRE-12)\n- [Site](https://greatstoneint.com/x)", approvalId }]);
    expect((await runVoiceTool("show_in_chat", { message: "x", approvalId: "nope" }, context)).isError).toBe(true);
  });

  it("decides an approval by voice only after a clear yes", async () => {
    const calls: string[] = [];
    const approvalId = "11111111-2222-3333-4444-555555555555";
    const context = ctx({ [`/approvals/${approvalId}/approve`]: { ok: true } }, calls);
    expect((await runVoiceTool("decide_approval", { approvalId, decision: "approve", confirmedByPerson: false }, context)).isError).toBe(true);
    expect(calls).toEqual([]);
    expect((await runVoiceTool("decide_approval", { approvalId, decision: "approve", confirmedByPerson: true }, context)).isError).toBe(false);
    expect(calls).toEqual([`POST /approvals/${approvalId}/approve`]);
  });

  // GRE-9453: "what do I need to decide" must read cards on tasks, not only approvals.
  describe("waiting_on_me", () => {
    // One clock for every card: cards with the same age must tie, or the newest-first order flakes (GRE-9956).
    const now = Date.now();
    const hoursAgo = (hours: number) => new Date(now - hours * 3_600_000).toISOString();
    const task = { kind: "issue", id: "i1", companyId: "c1", identifier: "GRE-483", title: "Register", status: "in_review", href: "/GRE/issues/GRE-483" };
    function card(id: string, overrides: { status?: string; kind?: string; addresseeUserId?: string | null; resolverUserIds?: string[]; hours?: number } = {}) {
      return {
        sourceKind: "issue_thread_interaction",
        subject: {
          kind: "interaction", id, companyId: "c1", title: `Six yes or no questions ${id}`, identifier: null,
          status: overrides.status ?? "pending", href: `/GRE/issues/GRE-483#interaction-${id}`,
          metadata: { kind: overrides.kind ?? "ask_user_questions", issueId: "i1", createdByAgentId: "a2" },
        },
        relatedIssue: task,
        createdAt: hoursAgo(overrides.hours ?? 1),
        resolverAudience: { addresseeUserId: overrides.addresseeUserId ?? null, resolverUserIds: overrides.resolverUserIds ?? [] },
      };
    }
    function approval(id: string, overrides: { status?: string; routedTo?: unknown; hours?: number } = {}) {
      return {
        sourceKind: "approval",
        routedTo: overrides.routedTo ?? null,
        subject: { kind: "approval", id, companyId: "c1", title: "Publish the homepage", identifier: null, status: overrides.status ?? "pending", href: `/GRE/approvals/${id}`, metadata: { requestedByAgentId: "a2" } },
        relatedIssue: null,
        createdAt: hoursAgo(overrides.hours ?? 1),
      };
    }
    async function waitingOnMe(items: unknown[]) {
      const calls: string[] = [];
      const context = ctx({ "/companies/c1/attention": { items }, "/companies/c1/agents": [{ id: "a2", name: "Everest", title: null, status: "idle" }] }, calls);
      context.viewerUserIds = ["u1", "local-board"];
      const result = await runVoiceTool("waiting_on_me", {}, context);
      expect(result.isError).toBe(false);
      expect(calls).toContain("GET /companies/c1/attention?all=true");
      return JSON.parse(result.text) as Array<Record<string, unknown>>;
    }

    it("lists a pending question card on a task, with approvals, newest first", async () => {
      const result = await waitingOnMe([approval("ap1", { hours: 5 }), card("q1", { hours: 2 })]);
      expect(result).toEqual([
        { kind: "questions", task: "GRE-483", taskTitle: "Register", about: "Six yes or no questions q1", from: "Everest", age: "2 hours", link: "/GRE/issues/GRE-483#interaction-q1" },
        { kind: "approval", about: "Publish the homepage", from: "Everest", age: "5 hours", approvalId: "ap1", link: "/GRE/approvals/ap1" },
      ]);
    });

    it("leaves out answered and withdrawn cards", async () => {
      const result = await waitingOnMe([card("answered", { status: "answered" }), card("withdrawn", { status: "cancelled" }), approval("done", { status: "approved" })]);
      expect(result).toEqual([]);
    });

    it("leaves out cards and approvals for another person", async () => {
      const result = await waitingOnMe([
        card("theirs", { addresseeUserId: "u2" }),
        card("their-resolvers", { resolverUserIds: ["u2"] }),
        card("agent-to-agent", { kind: "ask_agent" }),
        approval("routed", { routedTo: { userId: "u2", name: "Ben" } }),
        card("mine", { addresseeUserId: "u1" }),
        card("legacy-board", { resolverUserIds: ["local-board"], kind: "request_confirmation" }),
      ]);
      expect(result.map((item) => item.link)).toEqual([
        "/GRE/issues/GRE-483#interaction-mine",
        "/GRE/issues/GRE-483#interaction-legacy-board",
      ]);
      expect(result[1]?.kind).toBe("confirmation");
    });

    it("is empty when nothing waits", async () => {
      expect(await waitingOnMe([])).toEqual([]);
    });
  });

  it("reports errors to the model instead of throwing", async () => {
    const result = await runVoiceTool("get_task", { key: "GRE-1" }, ctx({}));
    expect(result.isError).toBe(true);
    expect(result.text).toContain("404");
    expect((await runVoiceTool("rm_rf", {}, ctx({}))).isError).toBe(true);
  });

  it("refuses a task from another organisation", async () => {
    const result = await runVoiceTool("get_task", { key: "gre-1" }, ctx({ "/issues/GRE-1": { id: "i1", companyId: "other" }, "/companies/c1/agents": [] }));
    expect(result.isError).toBe(true);
  });
});

describe("speech providers", () => {
  it("local: posts audio and text to the voice service", async () => {
    const seen: string[] = [];
    const client = createLocalSpeechClient("http://voice:8890/", {
      voice: "bm_george",
      fetchImpl: async (input, init) => {
        seen.push(`${init?.method ?? "GET"} ${input} ${typeof init?.body === "string" ? init.body : ""}`);
        if (String(input).includes("/stt")) return new Response(JSON.stringify({ text: " hello ", unsure: ["hello"] }));
        if (String(input).endsWith("/tts")) return new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "audio/wav" } });
        return new Response("{}", { status: 200 });
      },
    });
    expect(await client.health()).toEqual({ ok: true });
    expect(await client.transcribe(Buffer.from("x"), "audio/wav", { prompt: "Strata Freight, Everest." })).toEqual({ text: "hello", unsure: ["hello"] });
    expect(seen[1]).toContain("/stt?prompt=Strata+Freight%2C+Everest.");
    const spoken = await client.synthesize("Hi");
    expect([...spoken.audio]).toEqual([1, 2, 3]);
    expect(seen[2]).toContain('"voice":"bm_george"');
    expect(seen[2]).not.toContain('"style"');
    await client.synthesize("Hi", undefined, { style: "note" });
    expect(seen[3]).toContain('"style":"note"');
  });

  it("local: falls back to plain /stt when an older voice service does not know the word list", async () => {
    const seen: string[] = [];
    const client = createLocalSpeechClient("http://voice:8890", {
      fetchImpl: async (input) => {
        seen.push(String(input));
        if (String(input).endsWith("/stt")) return new Response(JSON.stringify({ text: "hello" }));
        return new Response(JSON.stringify({ error: "not found" }), { status: 404 });
      },
    });
    expect(await client.transcribe(Buffer.from("x"), "audio/wav", { prompt: "Acme" })).toEqual({ text: "hello", unsure: [] });
    expect(seen).toEqual(["http://voice:8890/stt?prompt=Acme", "http://voice:8890/stt"]);
  });

  it("local: reports a stopped service as not ready", async () => {
    const client = createLocalSpeechClient("http://voice:8890", { fetchImpl: async () => { throw new Error("ECONNREFUSED"); } });
    expect(await client.health()).toEqual({ ok: false, detail: "The voice service is not running" });
  });

  it("openai: uses the transcription and speech endpoints with the key", async () => {
    const seen: string[] = [];
    const client = createOpenAiSpeechClient({
      apiKey: "sk-test",
      fetchImpl: async (input, init) => {
        seen.push(String(input));
        expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer sk-test");
        if (String(input).endsWith("/audio/transcriptions")) return new Response(JSON.stringify({ text: "Hi there" }));
        return new Response(new Uint8Array([9]));
      },
    });
    expect(await client.transcribe(Buffer.from("x"), "audio/wav")).toEqual({ text: "Hi there", unsure: [] });
    expect((await client.synthesize("Hello")).contentType).toBe("audio/wav");
    expect(seen).toEqual(["https://api.openai.com/v1/audio/transcriptions", "https://api.openai.com/v1/audio/speech"]);
  });

  // GRE-8808: the iPhone app (and Safari) record AAC in MP4; named turn.webm it was misread.
  it("openai: names an iPhone recording by its real format", async () => {
    const names: string[] = [];
    const client = createOpenAiSpeechClient({
      apiKey: "sk-test",
      fetchImpl: async (_input, init) => {
        names.push(((init?.body as FormData).get("file") as File).name);
        return new Response(JSON.stringify({ text: "Hi" }));
      },
    });
    for (const type of ["audio/mp4", "audio/x-m4a", "audio/aac", "audio/mpeg", "audio/wav", "audio/webm;codecs=opus"]) {
      await client.transcribe(Buffer.from("x"), type);
    }
    expect(names).toEqual(["turn.m4a", "turn.m4a", "turn.m4a", "turn.mp3", "turn.wav", "turn.webm"]);
  });
});

describe("VoiceBrain process", () => {
  it("keeps one process for the call and streams each turn", async () => {
    const { VoiceBrain } = await import("./brain.js");
    const { fileURLToPath } = await import("node:url");
    const command = fileURLToPath(new URL("./__fixtures__/fake-claude.mjs", import.meta.url));
    const brain = new VoiceBrain({ command, model: "haiku", systemPrompt: "x", mcpUrl: "http://x", mcpToken: "t", env: { ...process.env, ANTHROPIC_API_KEY: "sk-should-be-removed" } });
    brain.start();
    try {
      for (const turn of ["hello", "again"]) {
        const events = [];
        for await (const event of brain.ask(turn)) events.push(event);
        expect(events.filter((event) => event.type === "text").map((event) => (event as { delta: string }).delta).join("")).toBe(`Sure. You said ${turn}.`);
        expect(events).toContainEqual({ type: "tool", name: "mcp__gsam_call__list_tasks" });
        expect(events.at(-1)).toMatchObject({ type: "done", isError: false });
      }
      expect(brain.alive).toBe(true);
      expect(brain.answering).toBe(false);
    } finally {
      brain.stop();
    }
  });
});

describe("voice call vocabulary", () => {
  it("puts learned and custom terms first, then the company's own names, then CRM names", () => {
    const vocabulary = composeVocabulary({
      stored: { vocabulary: ["Dagon"], corrections: [{ heard: "strata freak", meant: "Strata Freight" }] },
      companyName: "Acme",
      agentNames: ["Everest", "Mica", "everest"],
      projectNames: ["Website"],
      crmNames: ["Northwind", "Acme"],
    });
    expect(vocabulary.glossary).toEqual(["Strata Freight", "Dagon", "Acme", "Everest", "Mica", "Website", "Northwind"]);
    expect(vocabulary.sttPrompt).toBe("Strata Freight, Dagon, Acme, Everest, Mica, Website, Northwind.");
  });

  it("keeps the speech prompt inside the model's limit", () => {
    const prompt = sttPromptFor(Array.from({ length: 200 }, (_, index) => `Client number ${index}`));
    expect(prompt.length).toBeLessThanOrEqual(651);
    expect(prompt.endsWith(".")).toBe(true);
  });

  it("swaps known mis-hearings for what was meant, whole words only, any case", () => {
    const corrections = [{ heard: "strata freak", meant: "Strata Freight" }, { heard: "freak", meant: "Freq" }];
    expect(applyCorrections("How is Strata  Freak doing? Freaky.", corrections)).toEqual({
      text: "How is Strata Freight doing? Freaky.",
      applied: [corrections[0]],
    });
  });

  it("tells the brain which words were corrected or unsure", () => {
    const text = brainTurnText("Call doggone", { applied: [], unsure: ["doggone"] });
    expect(text).toContain("Call doggone");
    expect(text).toContain('not sure it heard these words right: "doggone"');
    expect(brainTurnText("Hi", { applied: [], unsure: [] })).toBe("Hi");
  });

  it("learns a correction once, newest first", () => {
    const first = withCorrection([], { heard: "strata freak", meant: "Strata Freight" });
    const again = withCorrection(first, { heard: "Strata Freak", meant: "StrataFreight" });
    expect(again).toEqual([{ heard: "Strata Freak", meant: "StrataFreight" }]);
    expect(withCorrection(first, { heard: "same", meant: "Same" })).toBe(first);
  });

  it("gives the brain the glossary and the rule to check unclear words", () => {
    const prompt = voiceCallSystemPrompt(
      { agentName: "Everest", agentTitle: null, companyName: "Acme", userName: "John" },
      composeVocabulary({ stored: { corrections: [{ heard: "strata freak", meant: "Strata Freight" }] } }),
    );
    expect(prompt).toContain("remember_term");
    expect(prompt).toContain('"strata freak" means "Strata Freight"');
    expect(vocabularyPrompt(composeVocabulary({}))).not.toContain("Glossary");
  });

  it("remember_term saves through the call", async () => {
    const saved: string[] = [];
    const ctx: VoiceToolContext = {
      baseUrl: "http://x", token: "t", companyId: "c", agentId: "a", agentName: "Everest",
      onRememberTerm: async (heard, meant) => { saved.push(`${heard}=${meant}`); },
    };
    expect((await runVoiceTool("remember_term", { heard: "doggone", meant: "Dagon" }, ctx)).isError).toBe(false);
    expect(saved).toEqual(["doggone=Dagon"]);
    expect((await runVoiceTool("remember_term", { heard: "x" }, ctx)).isError).toBe(true);
  });
});

describe("after the call", () => {
  it("asks for a short follow-up, not a recap", () => {
    expect(FOLLOW_UP_PROMPT).toContain("two to four sentences");
    expect(FOLLOW_UP_PROMPT).toContain("Do not recap the call");
    expect(FOLLOW_UP_PROMPT).toContain("NONE");
  });

  it("posts nothing when the agent has nothing to follow up", () => {
    expect(followUpText(" NONE ")).toBeNull();
    expect(followUpText("none.")).toBeNull();
    expect(followUpText("")).toBeNull();
    expect(followUpText(" I'll chase Northwind for the signed proposal today and let you know by Friday. ")).toBe(
      "I'll chase Northwind for the signed proposal today and let you know by Friday.",
    );
  });

  it("writes the follow-up while the brain is still up, then stops it", async () => {
    const order: string[] = [];
    const manager = new VoiceCallManager(
      () => { order.push("saved"); },
      () => { order.push("follow-up"); throw new Error("boom"); },
    );
    const call = { id: "c", timer: setInterval(() => undefined, 60_000), brain: { stop: () => order.push("stopped") }, cleanup: null, answers: new VoiceAnswerLedger() };
    manager.calls.set("c", call as never);
    await manager.end("c", "hung_up");
    expect(order).toEqual(["follow-up", "stopped", "saved"]);
    expect(manager.get("c")).toBeUndefined();
  });

  it("keeps only the answers not played to the end, in order", async () => {
    const ledger = new VoiceAnswerLedger();
    const first = ledger.open();
    ledger.add(first, "Hello John.");
    ledger.add(first, "Yes, I can hear you.");
    const second = ledger.open();
    ledger.add(second, "Two tasks are blocked.");
    ledger.open(); // nothing was said
    expect(ledger.unplayed()).toEqual(["Hello John. Yes, I can hear you.", "Two tasks are blocked."]);
    const waiting = ledger.settled(60_000);
    ledger.markPlayed(first);
    ledger.markPlayed(second);
    ledger.markPlayed(second);
    await waiting;
    expect(ledger.unplayed()).toEqual([]);
    expect(unplayedAnswersComment([])).toBeNull();
    expect(unplayedAnswersComment(["A.", "B."])).toBe("From the voice call (did not play):\n\nA.\n\nB.");
  });

  it("is on unless switched off in Settings", () => {
    expect(resolveVoiceCallSettings({}).followUp).toBe(true);
    expect(resolveVoiceCallSettings({}, { followUp: false }).followUp).toBe(false);
  });
});

import express, { Router, type Request, type Response } from "express";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { agents, authUsers, companies, type Db } from "@greatstone/db";
import { badRequest, forbidden, notFound, unprocessable } from "../errors.js";
import { MAX_ATTACHMENT_BYTES } from "../attachment-types.js";
import { MAX_READ_ALOUD_CHARS, MAX_VOICE_NOTE_CHARS, synthesizeReadAloud, synthesizeVoiceNote } from "../services/voice-calls/voice-notes.js";
import { logActivity } from "../services/activity-log.js";
import { agentMessageService } from "../services/agent-messages.js";
import { issueService } from "../services/issues.js";
import { boardAuthService } from "../services/board-auth.js";
import { logger } from "../middleware/logger.js";
import {
  VoiceCallManager,
  resolveVoiceCallSettings,
  speechClientFor,
  FOLLOW_UP_PROMPT,
  followUpText,
  transcriptMarkdown,
  voiceCallReadiness,
  type VoiceCall,
} from "../services/voice-calls/calls.js";
import { brainCredentialsForCall } from "../services/voice-calls/brain-credentials.js";
import { instanceSettingsService } from "../services/instance-settings.js";
import { SentenceChunker, speakable } from "../services/voice-calls/speech.js";
import { VOICE_CALL_TOOLS, runVoiceTool } from "../services/voice-calls/tools.js";
import { gsamRequest } from "../services/voice-calls/loopback.js";
import { applyCorrections, brainTurnText, loadVoiceVocabulary, withCorrection } from "../services/voice-calls/vocabulary.js";
import { viewerPrincipalUserIds } from "../services/board-identity.js";
import { assertBoard, assertCompanyAccess } from "./authz.js";
import {
  acceptMcpMessage,
  classifyMcpMessage,
  sendMcpGetNotAllowed,
  sendMcpInvalidRequest,
  sendMcpMethodNotFound,
} from "./mcp-streamable-http.js";

// Voice calls with an agent, run on this machine: the browser sends each
// spoken turn as audio, the local voice service turns it into text, a Claude
// Code process on the subscription answers (with this call's GSAM tools), and
// each sentence is spoken back by the local voice service as soon as it is
// written. See doc/VOICE-CALLS.md.

const TOOL_LABELS: Record<string, string> = {
  search_gsam: "Searching GSAM",
  list_tasks: "Checking tasks",
  get_task: "Opening the task",
  list_agents: "Checking the team",
  company_overview: "Checking the numbers",
  pending_approvals: "Checking approvals",
  hand_to_agent: "Handing it over",
  show_in_chat: "Putting it in the chat",
  decide_approval: "Recording your decision",
  remember_term: "Noting that word",
  end_call: "Ending the call",
};

/** How long a turn waits for the answer before it to finish; after that the brain is restarted. */
const ANSWER_WAIT_MS = 90_000;

function toolLabel(name: string) {
  const short = name.split("__").pop() ?? name;
  return TOOL_LABELS[short] ?? "Working on it";
}

function londonStamp(date: Date) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Europe/London",
  }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "00";
  return `${get("year")}${get("month")}${get("day")}-${get("hour")}${get("minute")}`;
}

export function voiceCallRoutes(db: Db, opts: { serverPort: number; env?: NodeJS.ProcessEnv; manager?: VoiceCallManager }) {
  const router = Router();
  const env = opts.env ?? process.env;
  const selfBaseUrl = () => (env.GSAM_API_URL?.trim() || `http://127.0.0.1:${opts.serverPort}`).replace(/\/+$/, "");
  const boardAuth = boardAuthService(db);

  const saveTranscript = async (call: VoiceCall, reason: string) => {
    try {
      if (call.transcript.length > 0) {
        const chat = await gsamRequest<{ id: string }>(call.tools, `/companies/${call.companyId}/chats/${encodeURIComponent(call.agentId)}`, { method: "POST", body: {} });
        await gsamRequest(call.tools, `/issues/${chat.id}/documents/voice-call-${londonStamp(call.startedAt)}`, {
          method: "PUT",
          body: { title: `Voice call, ${call.startedAt.toISOString().slice(0, 10)}`, format: "markdown", body: transcriptMarkdown(call) },
        });
      }
    } catch (error) {
      logger.warn({ err: error, callId: call.id }, "Could not save the voice call transcript");
    }
    try {
      await boardAuth.revokeBoardApiKey(call.boardKeyId, { userId: call.userId, revokedVia: "board_api_key_lifecycle" });
    } catch (error) {
      logger.warn({ err: error, callId: call.id }, "Could not revoke the voice call key");
    }
    await logActivity(db, {
      companyId: call.companyId,
      actorType: "user",
      actorId: call.userId,
      agentId: call.agentId,
      runId: null,
      action: "voice_call.ended",
      entityType: "agent",
      entityId: call.agentId,
      details: { reason, turns: call.transcript.length, minutes: Math.round((Date.now() - call.startedAt.getTime()) / 60_000) },
    }).catch(() => undefined);
  };

  // Answers the person never heard go on the call's task as one comment from
  // the agent, so a call with no sound still gets them an answer (GRE-7882).
  const postUnplayed = async (call: VoiceCall, comment: string) => {
    try {
      const chat = await gsamRequest<{ id: string }>(call.tools, `/companies/${call.companyId}/chats/${encodeURIComponent(call.agentId)}`, { method: "POST", body: {} });
      await issueService(db).addComment(chat.id, comment, { agentId: call.agentId });
    } catch (error) {
      logger.warn({ err: error, callId: call.id }, "Could not post the voice call's unplayed answers");
    }
  };

  const manager = opts.manager ?? new VoiceCallManager(saveTranscript, (call, reason) => writeFollowUp(call, reason), postUnplayed);
  const instanceSettings = instanceSettingsService(db);
  const currentSettings = async () => resolveVoiceCallSettings(env, (await instanceSettings.getGeneral()).voiceCalls);

  // show_in_chat: the agent's own message in its chat with the caller, with
  // an approval card when asked. Agents that may not message people first
  // (below the executives) still post in the chat the caller is already in.
  const showInChat = async (
    call: { companyId: string; userId: string; agentId: string; tools: VoiceCall["tools"] },
    message: { body: string; approvalId?: string },
  ) => {
    try {
      await agentMessageService(db).send(call.companyId, call.agentId, { userId: call.userId, body: message.body, priority: "normal", ...(message.approvalId ? { approvalId: message.approvalId } : {}) });
    } catch (error) {
      if (message.approvalId) throw error;
      logger.info({ err: error, agentId: call.agentId }, "Voice call: posting in the caller's chat instead of an agent message");
      const chat = await gsamRequest<{ id: string }>(call.tools, `/companies/${call.companyId}/chats/${encodeURIComponent(call.agentId)}`, { method: "POST", body: {} });
      await issueService(db).addComment(chat.id, message.body, { agentId: call.agentId });
    }
  };

  // After the person hangs up, the agent sends one short written follow-up in
  // its chat (what it will do next, what it needs), written by the call's own
  // brain while it still has the call in mind. Not a recap: the transcript is
  // saved as a document. The agent can reply NONE when there is nothing to say.
  const writeFollowUp = async (call: VoiceCall, reason: string) => {
    if (!call.followUp || reason === "replaced" || reason === "server_stopping") return;
    if (!call.transcript.some((line) => line.who === "person") || !call.brain.alive) return;
    if (call.brain.answering) {
      call.brain.interrupt();
      await call.brain.settle(5_000);
    }
    let raw = "";
    for await (const event of call.brain.ask(FOLLOW_UP_PROMPT, AbortSignal.timeout(30_000))) {
      if (event.type === "text") raw += event.delta;
    }
    const text = followUpText(raw);
    if (text) await showInChat(call, { body: text });
  };

  // Learned mis-hearings are kept in Settings (voiceCalls.corrections), so
  // every later call, on any device, hears the word right.
  const rememberTerm = async (call: { companyId: string; userId: string; agentId: string }, heard: string, meant: string) => {
    const stored = (await instanceSettings.getGeneral()).voiceCalls ?? {};
    await instanceSettings.updateGeneral({ voiceCalls: { ...stored, corrections: withCorrection(stored.corrections ?? [], { heard, meant }) } });
    await logActivity(db, {
      companyId: call.companyId,
      actorType: "user",
      actorId: call.userId,
      agentId: call.agentId,
      runId: null,
      action: "voice_call.term_learned",
      entityType: "agent",
      entityId: call.agentId,
      details: { heard, meant },
    }).catch(() => undefined);
  };

  const ownCall = (req: Request) => {
    const call = manager.get(req.params.callId as string);
    if (!call) throw notFound("This call has ended");
    if (req.actor.type !== "board" || req.actor.userId !== call.userId) throw forbidden("Not your call");
    return call;
  };

  router.get("/companies/:companyId/voice-calls/status", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    const settings = await currentSettings();
    const ready = await voiceCallReadiness(settings, speechClientFor(settings));
    res.setHeader("Cache-Control", "private, no-store");
    res.json({
      enabled: ready.ok,
      detail: ready.ok ? null : ready.detail ?? null,
      speech: settings.speech,
      model: settings.brainModel,
      maxMinutes: settings.maxMinutes,
    });
  });

  router.post("/companies/:companyId/voice-calls", async (req, res) => {
    assertBoard(req);
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    const userId = req.actor.userId;
    if (!userId) throw forbidden("Board user context required");
    const stored = (await instanceSettings.getGeneral()).voiceCalls;
    const settings = resolveVoiceCallSettings(env, stored);
    const speech = speechClientFor(settings);
    const ready = await voiceCallReadiness(settings, speech);
    if (!ready.ok || !speech) throw forbidden(`Voice calls are not available: ${ready.detail ?? "the voice service is not running"}`);
    const agentId = typeof req.body?.agentId === "string" ? req.body.agentId.trim() : "";
    if (!agentId) throw badRequest("agentId is required");
    const [agent] = await db
      .select({ id: agents.id, name: agents.name, title: agents.title, companyId: agents.companyId, adapterType: agents.adapterType, runtimeConfig: agents.runtimeConfig })
      .from(agents)
      .where(and(eq(agents.id, agentId), eq(agents.companyId, companyId)))
      .limit(1);
    if (!agent) throw notFound("Agent not found");
    const [company] = await db.select({ name: companies.name }).from(companies).where(eq(companies.id, companyId)).limit(1);
    const [user] = await db.select({ name: authUsers.name }).from(authUsers).where(eq(authUsers.id, userId)).limit(1);

    // One call per person: a new call replaces an old one left open in another tab.
    for (const existing of manager.calls.values()) {
      if (existing.userId === userId) await manager.end(existing.id, "replaced");
    }

    // The brain runs on the agent's own AI account for this person (or this
    // machine's Claude sign-in when the agent has none).
    const credentials = await brainCredentialsForCall(db, { agent, userId, model: settings.brainModel });
    const key = await boardAuth.createNamedBoardApiKey({
      userId,
      name: `Voice call with ${agent.name}`,
      expiresAt: new Date(Date.now() + (settings.maxMinutes + 5) * 60_000),
    });
    const call = manager.start({
      settings,
      speech,
      brainEnv: credentials.env,
      cleanup: credentials.cleanup,
      companyId,
      userId,
      viewerUserIds: await viewerPrincipalUserIds(db, companyId, userId),
      agentId: agent.id,
      persona: { agentName: agent.name, agentTitle: agent.title, companyName: company?.name ?? "the company", userName: user?.name?.split(/\s+/)[0] ?? null },
      boardKey: { id: key.id, token: key.token },
      selfBaseUrl: selfBaseUrl(),
      vocabulary: await loadVoiceVocabulary(db, companyId, stored).catch((error: unknown) => {
        logger.warn({ err: error }, "Could not load the voice call vocabulary");
        return undefined;
      }),
      onRememberTerm: (heard, meant) => rememberTerm({ companyId, userId, agentId: agent.id }, heard, meant),
      // Runs only once the call exists (tools are called after start).
      onShowInChat: (message) => showInChat(call, message),
    });
    await logActivity(db, {
      companyId,
      actorType: "user",
      actorId: userId,
      agentId: agent.id,
      runId: null,
      action: "voice_call.started",
      entityType: "agent",
      entityId: agent.id,
      details: { callId: call.id, brainModel: settings.brainModel, speech: settings.speech, account: credentials.accountLabel },
    });
    res.setHeader("Cache-Control", "private, no-store");
    res.status(201).json({ callId: call.id, agentName: agent.name, maxMinutes: settings.maxMinutes });
  });

  // One spoken turn. Body: the recorded audio (or empty with ?greet=1 to have
  // the agent open the call). Answers newline-delimited JSON as it happens:
  // heard, status, say (with audio), end, error, done.
  router.post(
    "/voice-calls/:callId/turns",
    express.raw({ type: () => true, limit: "8mb" }),
    async (req, res) => {
      const call = ownCall(req);
      manager.touch(call);
      const abort = new AbortController();
      // True while this turn's own answer is being written. A turn the person
      // walks away from stops only that answer, never a later turn's.
      let asking = false;
      res.on("close", () => {
        if (!res.writableEnded) {
          abort.abort();
          if (asking) call.brain.interrupt();
        }
      });

      res.status(200);
      res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
      res.setHeader("Cache-Control", "no-store, no-transform");
      res.setHeader("X-Accel-Buffering", "no");
      res.flushHeaders();
      const write = (event: Record<string, unknown>) => {
        if (!abort.signal.aborted) res.write(`${JSON.stringify(event)}\n`);
      };

      // The greeting answers nothing, so only answers to the person are kept
      // until the browser says they played.
      const greet = req.query.greet === "1";
      let answerId: string | null = null;
      try {
        let prompt: string;
        if (greet) {
          if (call.brain.answering) {
            call.brain.interrupt();
            await call.brain.settle();
          }
          prompt = "(The call has just connected. Greet the person by name in one short, natural sentence and ask what they need. Do not use tools.)";
        } else {
          const audio = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
          if (audio.length < 1000) {
            write({ type: "heard", text: "" });
            write({ type: "done" });
            return res.end();
          }
          const transcript = await call.speech.transcribe(audio, req.header("content-type") ?? "audio/webm", {
            signal: abort.signal,
            prompt: call.vocabulary.sttPrompt || undefined,
          });
          const corrected = applyCorrections(transcript.text, call.vocabulary.corrections);
          const heard = corrected.text;
          write({ type: "heard", text: heard, unsure: transcript.unsure });
          if (!heard || /^[\s.,!?]*$/.test(heard)) {
            write({ type: "done" });
            return res.end();
          }
          call.transcript.push({ who: "person", text: heard, at: new Date() });
          prompt = brainTurnText(heard, { applied: corrected.applied, unsure: transcript.unsure });
          // Words said while the agent is still answering are answered next.
          // Cutting the answer off here lost it before the person heard it
          // (GRE-7828). The browser cancels an answer the person talks over,
          // which interrupts it through the close handler above.
          if (call.brain.answering) await call.brain.settle(ANSWER_WAIT_MS);
          if (abort.signal.aborted) return res.end();
        }

        // Speak sentences in order, but synthesise each as soon as it is written.
        const chunker = new SentenceChunker();
        let spoken = "";
        let chain: Promise<void> = Promise.resolve();
        let seq = 0;
        const speak = (sentence: string) => {
          const text = speakable(sentence);
          if (!text) return;
          spoken += (spoken ? " " : "") + text;
          if (!greet) {
            answerId ??= call.answers.open();
            call.answers.add(answerId, text);
          }
          const index = seq++;
          const audio = call.speech.synthesize(text, abort.signal).catch((error: unknown) => {
            logger.warn({ err: error }, "Voice synthesis failed");
            return null;
          });
          chain = chain.then(async () => {
            const result = await audio;
            write({ type: "say", seq: index, text, audio: result ? result.audio.toString("base64") : null, contentType: result?.contentType ?? null, answerId });
          });
        };

        asking = true;
        for await (const event of call.brain.ask(prompt, abort.signal)) {
          if (event.type === "text") {
            for (const sentence of chunker.push(event.delta)) speak(sentence);
          } else if (event.type === "tool") {
            // A tool call ends a sentence the model may not have closed.
            for (const sentence of chunker.flush()) speak(sentence);
            write({ type: "status", text: toolLabel(event.name) });
          } else if (event.type === "done") {
            for (const sentence of chunker.flush()) speak(sentence);
            if (event.isError && !abort.signal.aborted && !spoken) {
              write({ type: "error", text: call.brain.lastError?.message ?? "The agent could not answer" });
            }
          }
        }
        asking = false;
        await chain;
        if (spoken) call.transcript.push({ who: "agent", text: spoken, at: new Date() });
        manager.touch(call);
        if (call.endRequested) {
          write({ type: "end" });
          void manager.end(call.id, "agent_hung_up");
        }
        write({ type: "done" });
      } catch (error) {
        if (!abort.signal.aborted) {
          logger.warn({ err: error, callId: call.id }, "Voice call turn failed");
          write({ type: "error", text: error instanceof Error ? error.message : "The turn failed" });
          write({ type: "done" });
        }
      }
      if (!res.writableEnded) res.end();
    },
  );

  // The browser played this answer to the end. Accepted while the call
  // closes too: the agent's goodbye plays after the server has ended the call.
  router.post("/voice-calls/:callId/answers/:answerId/played", async (req, res) => {
    const call = manager.getOrClosing(req.params.callId as string);
    if (!call) throw notFound("This call has ended");
    if (req.actor.type !== "board" || req.actor.userId !== call.userId) throw forbidden("Not your call");
    call.answers.markPlayed(req.params.answerId as string);
    res.status(204).end();
  });

  router.delete("/voice-calls/:callId", async (req, res) => {
    const call = ownCall(req);
    // The follow-up is written after the call closes; the person does not wait for it.
    void manager.end(call.id, "hung_up");
    res.status(204).end();
  });

  // The call's own MCP endpoint, used only by its Claude Code process. It
  // authenticates with the call's board key, so it is never reachable with a
  // browser session.
  router.get("/voice-calls/:callId/mcp", (_req, res) => sendMcpGetNotAllowed(res));
  router.post("/voice-calls/:callId/mcp", async (req: Request, res: Response) => {
    const call = manager.get(req.params.callId as string);
    if (!call || req.actor.type !== "board" || req.actor.keyId !== call.boardKeyId) throw forbidden("Not this call's key");
    const message = classifyMcpMessage(req.body);
    if (message.kind === "invalid") return sendMcpInvalidRequest(res);
    if (message.kind !== "request") return acceptMcpMessage(res);
    const { id, method } = message;
    const send = (result: unknown) => res.json({ jsonrpc: "2.0", id, result });
    if (method === "initialize") {
      return send({ protocolVersion: "2025-03-26", capabilities: { tools: { listChanged: false } }, serverInfo: { name: "gsam-voice-call", version: "1" } });
    }
    if (method === "ping") return send({});
    if (method === "tools/list") {
      return send({
        tools: VOICE_CALL_TOOLS.map((tool) => ({
          name: tool.name,
          description: tool.name === "hand_to_agent" ? tool.description.replace("the agent's written chat", `${call.agentName}'s written chat`) : tool.description,
          inputSchema: tool.inputSchema,
        })),
      });
    }
    if (method !== "tools/call") return sendMcpMethodNotFound(res, id);
    const params = message.params as { name?: unknown; arguments?: unknown } | undefined;
    manager.touch(call);
    const result = await runVoiceTool(
      typeof params?.name === "string" ? params.name : "",
      (params?.arguments ?? {}) as Record<string, unknown>,
      call.tools,
    );
    return send({ isError: result.isError, content: [{ type: "text", text: result.text }] });
  });

  // A voice note for the phone (John, 10 Dec 2026): the agent sends text and
  // gets back a CAF file, which Messages shows as a voice note. The agent then
  // attaches it to its chat reply with the upload helper, as for any file.
  router.post("/agents/me/voice-notes", express.json({ limit: "64kb" }), async (req, res) => {
    if (req.actor.type !== "agent" || !req.actor.agentId || !req.actor.companyId) {
      throw forbidden("Agent authentication required");
    }
    const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
    if (!text) throw badRequest("text is required");
    if (text.length > MAX_VOICE_NOTE_CHARS * 2) throw badRequest(`text must be at most ${MAX_VOICE_NOTE_CHARS} characters once spoken`);
    const speech = speechClientFor(await currentSettings());
    const health = speech ? await speech.health() : { ok: false, detail: "Speech is not set up" };
    if (!speech || !health.ok) {
      throw unprocessable(`Voice notes need speech, which is not available: ${health.detail ?? "the voice service is not running"}. Set it in Settings > Organisation > Voice calls, or reply in text.`);
    }
    let audio: Buffer;
    try {
      audio = await synthesizeVoiceNote(speech, text, AbortSignal.timeout(120_000));
    } catch (error) {
      throw unprocessable(`Could not make the voice note: ${error instanceof Error ? error.message : "speech failed"}`);
    }
    if (audio.length > MAX_ATTACHMENT_BYTES) throw unprocessable("The voice note is too long to send; shorten it or reply in text");
    await logActivity(db, {
      companyId: req.actor.companyId,
      actorType: "agent",
      actorId: req.actor.agentId,
      agentId: req.actor.agentId,
      runId: req.actor.runId ?? null,
      action: "voice_note.created",
      entityType: "agent",
      entityId: req.actor.agentId,
      details: { characters: text.length, bytes: audio.length, speech: speech.provider },
    }).catch(() => undefined);
    res.setHeader("Content-Type", "audio/x-caf");
    res.setHeader("Content-Disposition", 'attachment; filename="voice-note.caf"');
    res.setHeader("Cache-Control", "no-store");
    res.send(audio);
  });

  // Read a reply aloud in the app (John, 16 Dec 2026, GRE-8807): the browser
  // sends an agent message's text and plays back WAV in the same voice as the
  // phone voice notes. No new speech provider: Settings > Organisation >
  // Voice calls decides where the voice comes from.
  router.post("/companies/:companyId/speech", express.json({ limit: "64kb" }), async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId, { boardChatWrite: true });
    const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
    if (!text) throw badRequest("text is required");
    if (text.length > MAX_READ_ALOUD_CHARS * 4) throw badRequest(`text must be at most ${MAX_READ_ALOUD_CHARS * 4} characters`);
    const settings = await currentSettings();
    const speech = speechClientFor(settings);
    const health = speech ? await speech.health() : { ok: false, detail: settings.speech === "off" ? "Speech is off in Settings" : "Speech is not set up" };
    if (!speech || !health.ok) {
      throw unprocessable(`Speech is not available: ${health.detail ?? "the voice service is not running"}. Set it in Settings > Organisation > Voice calls.`);
    }
    let spoken: { wav: Buffer; truncated: boolean };
    try {
      spoken = await synthesizeReadAloud(speech, text, AbortSignal.timeout(120_000));
    } catch (error) {
      throw unprocessable(`Could not read this aloud: ${error instanceof Error ? error.message : "speech failed"}`);
    }
    res.setHeader("Content-Type", "audio/wav");
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Speech-Truncated", spoken.truncated ? "1" : "0");
    res.send(spoken.wav);
  });

  return { router, manager };
}

import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";

/**
 * The "brain" of a voice call: one Claude Code process kept open for the whole
 * call (stream-json in and out), so each turn skips the start-up cost. It runs
 * on the machine's Claude subscription sign-in, the same one GSAM's agents use,
 * and sees only this call's GSAM tools over MCP.
 */

export type BrainEvent =
  | { type: "text"; delta: string }
  | { type: "tool"; name: string }
  | { type: "done"; text: string; isError: boolean };

export interface BrainOptions {
  command: string;
  model: string;
  systemPrompt: string;
  mcpUrl: string;
  mcpToken: string;
  /** Extra env for the child. ANTHROPIC_API_KEY is always removed unless allowApiKey. */
  env?: NodeJS.ProcessEnv;
  allowApiKey?: boolean;
}

export const VOICE_MCP_SERVER_NAME = "gsam_call";

export function brainArgs(opts: BrainOptions, mcpConfigPath: string): string[] {
  return [
    "--print",
    "--input-format", "stream-json",
    "--output-format", "stream-json",
    "--verbose",
    "--include-partial-messages",
    "--model", opts.model,
    "--system-prompt", opts.systemPrompt,
    "--mcp-config", mcpConfigPath,
    "--strict-mcp-config",
    "--allowedTools", `mcp__${VOICE_MCP_SERVER_NAME}`,
    // The call needs no files, shell or web: only its GSAM tools.
    "--disallowedTools", "Bash,Edit,Write,Read,Glob,Grep,NotebookEdit,WebFetch,WebSearch,Task,TodoWrite",
  ];
}

export function brainEnv(opts: Pick<BrainOptions, "env" | "allowApiKey">): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...(opts.env ?? process.env) };
  // Subscription only: a stray API key in the server's env would bill per token.
  if (!opts.allowApiKey) {
    delete env.ANTHROPIC_API_KEY;
    delete env.ANTHROPIC_AUTH_TOKEN;
  }
  return env;
}

/** Turns one stream-json line into brain events. Exported for tests. */
export function parseBrainLine(line: string): BrainEvent[] {
  let message: Record<string, unknown>;
  try {
    message = JSON.parse(line) as Record<string, unknown>;
  } catch {
    return [];
  }
  if (message.type === "stream_event") {
    const event = message.event as Record<string, unknown> | undefined;
    if (event?.type === "content_block_delta") {
      const delta = event.delta as Record<string, unknown> | undefined;
      if (delta?.type === "text_delta" && typeof delta.text === "string") return [{ type: "text", delta: delta.text }];
    }
    if (event?.type === "content_block_start") {
      const block = event.content_block as Record<string, unknown> | undefined;
      if (block?.type === "tool_use" && typeof block.name === "string") return [{ type: "tool", name: block.name }];
    }
    return [];
  }
  if (message.type === "result") {
    return [{
      type: "done",
      text: typeof message.result === "string" ? message.result : "",
      isError: message.is_error === true || (typeof message.subtype === "string" && message.subtype !== "success"),
    }];
  }
  return [];
}

export class VoiceBrain {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private dir: string | null = null;
  private listeners = new Set<(event: BrainEvent) => void>();
  private busy = false;
  private exitError: Error | null = null;
  stderr = "";

  constructor(private readonly opts: BrainOptions) {}

  start() {
    if (this.proc) return;
    this.dir = mkdtempSync(path.join(tmpdir(), "gsam-voice-"));
    const mcpConfigPath = path.join(this.dir, "mcp.json");
    writeFileSync(
      mcpConfigPath,
      JSON.stringify({
        mcpServers: {
          [VOICE_MCP_SERVER_NAME]: {
            type: "http",
            url: this.opts.mcpUrl,
            headers: { Authorization: `Bearer ${this.opts.mcpToken}` },
          },
        },
      }),
      { mode: 0o600 },
    );
    const proc = spawn(this.opts.command, brainArgs(this.opts, mcpConfigPath), {
      cwd: this.dir,
      env: brainEnv(this.opts),
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.proc = proc;
    proc.stderr.on("data", (chunk: Buffer) => {
      this.stderr = (this.stderr + chunk.toString("utf8")).slice(-4000);
    });
    proc.on("error", (error) => {
      this.exitError = error;
      this.emit({ type: "done", text: "", isError: true });
    });
    proc.on("exit", (code) => {
      this.exitError ??= new Error(`Voice brain stopped (exit ${code}). ${this.stderr.trim().slice(-300)}`);
      if (this.busy) this.emit({ type: "done", text: "", isError: true });
      this.proc = null;
    });
    createInterface({ input: proc.stdout }).on("line", (line) => {
      for (const event of parseBrainLine(line)) this.emit(event);
    });
  }

  get alive() {
    return this.proc !== null;
  }

  get lastError() {
    return this.exitError;
  }

  private emit(event: BrainEvent) {
    if (event.type === "done") this.busy = false;
    for (const listener of [...this.listeners]) listener(event);
  }

  /** Sends one spoken turn and yields the reply as it streams. */
  async *ask(text: string, signal?: AbortSignal): AsyncGenerator<BrainEvent> {
    if (!this.proc) this.start();
    if (!this.proc) throw this.exitError ?? new Error("Voice brain did not start");
    if (this.busy) throw new Error("Still answering the last question");
    this.busy = true;
    const queue: BrainEvent[] = [];
    let wake: (() => void) | null = null;
    const listener = (event: BrainEvent) => {
      queue.push(event);
      wake?.();
    };
    this.listeners.add(listener);
    const onAbort = () => listener({ type: "done", text: "", isError: true });
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      this.proc.stdin.write(`${JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "text", text }] } })}\n`);
      for (;;) {
        while (queue.length === 0) await new Promise<void>((resolve) => (wake = resolve));
        wake = null;
        const event = queue.shift()!;
        yield event;
        if (event.type === "done") return;
      }
    } finally {
      this.listeners.delete(listener);
      signal?.removeEventListener("abort", onAbort);
      // If the caller walked away mid-answer (barge-in), the process still
      // finishes that turn; the next ask waits on busy, so drop the flag only
      // when the result line arrives.
    }
  }

  /** True while the previous reply is still being written (after a barge-in). */
  get answering() {
    return this.busy;
  }

  /**
   * Asks Claude Code to stop the reply in progress (barge-in). Uses the
   * stream-json control protocol; older CLIs ignore it and the turn simply
   * finishes in the background.
   */
  interrupt() {
    if (!this.proc || !this.busy) return;
    const requestId = `voice-interrupt-${Date.now()}`;
    this.proc.stdin.write(`${JSON.stringify({ type: "control_request", request_id: requestId, request: { subtype: "interrupt" } })}\n`);
  }

  /** Waits for an interrupted reply to finish so the next turn can start. */
  async settle(timeoutMs = 20_000) {
    const started = Date.now();
    while (this.busy && this.proc && Date.now() - started < timeoutMs) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (this.busy) {
      // Stuck: restart the process. The conversation so far is lost, but the call goes on.
      this.stop();
      this.busy = false;
    }
  }

  stop() {
    const proc = this.proc;
    this.proc = null;
    if (proc) {
      proc.stdin.end();
      proc.kill("SIGTERM");
      setTimeout(() => proc.kill("SIGKILL"), 3000).unref();
    }
    if (this.dir) {
      rmSync(this.dir, { recursive: true, force: true });
      this.dir = null;
    }
  }
}

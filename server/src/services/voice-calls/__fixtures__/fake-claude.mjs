#!/usr/bin/env node
// Stands in for `claude --input-format stream-json`: answers each user line
// with two text deltas, a tool start and a result, like Claude Code does.
import { createInterface } from "node:readline";
const out = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);
out({ type: "system", subtype: "init" });
createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  if (message.type !== "user") return;
  const text = message.message.content[0].text;
  out({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "Sure. " } } });
  out({ type: "stream_event", event: { type: "content_block_start", content_block: { type: "tool_use", name: "mcp__gsam_call__list_tasks" } } });
  out({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: `You said ${text}.` } } });
  out({ type: "result", subtype: "success", result: `Sure. You said ${text}.`, is_error: false, env: process.env.ANTHROPIC_API_KEY ?? null });
});

#!/usr/bin/env node
// Usage: GSAM_PERF_BASE_URL=<sandbox url> pnpm perf:issue-chat-long-thread [--allow-live]
// No default base URL, and port 3100 (the live app) needs --allow-live (GRE-8172).

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolvePerfTarget, selectBoardToken } from "./measure-issue-chat-long-thread-lib.mjs";

const target = resolvePerfTarget();
if (target.error) {
  console.error(target.error);
  process.exit(2);
}
const { url, origin } = target;

function loadBoardToken() {
  const authPath = path.resolve(os.homedir(), ".gsam/auth.json");
  try {
    return selectBoardToken(JSON.parse(fs.readFileSync(authPath, "utf-8")), origin);
  } catch {
    return null;
  }
}

// Loaded after the checks so a refused run starts no browser.
const { chromium } = await import("@playwright/test");
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const boardToken = process.env.GSAM_PERF_BEARER_TOKEN || loadBoardToken();

if (boardToken) {
  await page.route(`${origin}/**`, async (route) => {
    await route.continue({
      headers: { ...route.request().headers(), Authorization: `Bearer ${boardToken}` },
    });
  });
}

try {
  const startedAt = Date.now();
  await page.goto(url, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="issue-chat-long-thread-perf"]', { timeout: 30_000 });
  await page.waitForFunction(() => {
    const target = Number(document.querySelector('[data-testid="perf-fixture-row-target"]')?.textContent ?? "450");
    const renderedRows = document.querySelectorAll('[data-testid="issue-chat-message-row"]').length;
    const virtualizer = document.querySelector('[data-testid="issue-chat-thread-virtualizer"]');
    if (!virtualizer) return renderedRows >= target;
    const virtualCount = Number(virtualizer.getAttribute("data-virtual-count") ?? "0");
    return virtualCount >= target && renderedRows > 0 && renderedRows < target;
  }, null, { timeout: 60_000 });
  const rowReadyMs = Date.now() - startedAt;

  const metrics = await page.evaluate(async () => {
    const text = (testId) => document.querySelector(`[data-testid="${testId}"]`)?.textContent?.trim() ?? "";
    const numericMs = (testId) => {
      const value = text(testId).replace(/\s*ms$/, "");
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : null;
    };

    const rowCount = document.querySelectorAll('[data-testid="issue-chat-message-row"]').length;
    const virtualizer = document.querySelector('[data-testid="issue-chat-thread-virtualizer"]');
    const virtualCount = Number(virtualizer?.getAttribute("data-virtual-count") ?? "0");
    const assistantRowCount = document.querySelectorAll('[data-testid="issue-chat-message-row"][data-message-role="assistant"]').length;
    const systemRowCount = document.querySelectorAll('[data-testid="issue-chat-message-row"][data-message-role="system"]').length;
    const userRowCount = document.querySelectorAll('[data-testid="issue-chat-message-row"][data-message-role="user"]').length;
    const markdownRows = Number(text("perf-fixture-markdown-rows"));
    const commitCount = Number(text("perf-commit-count"));
    const scrollStartY = window.scrollY;
    const scrollTarget = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    const scrollStartedAt = performance.now();
    window.scrollTo({ top: scrollTarget, behavior: "instant" });
    await new Promise((resolve) => requestAnimationFrame(() => resolve()));
    await new Promise((resolve) => requestAnimationFrame(() => resolve()));
    const scrollResponsiveMs = performance.now() - scrollStartedAt;

    return {
      url: window.location.href,
      fixtureRowTarget: Number(text("perf-fixture-row-target")),
      virtualized: Boolean(virtualizer),
      virtualCount,
      rowCount,
      assistantRowCount,
      userRowCount,
      systemRowCount,
      markdownRows,
      commitCount,
      mountActualDurationMs: numericMs("perf-mount-duration"),
      latestActualDurationMs: numericMs("perf-latest-duration"),
      maxActualDurationMs: numericMs("perf-max-duration"),
      totalActualDurationMs: numericMs("perf-total-duration"),
      reactProfilerAvailable: commitCount > 0,
      scrollResponsiveMs: Number(scrollResponsiveMs.toFixed(1)),
      scrollDeltaPx: Math.round(Math.abs(window.scrollY - scrollStartY)),
      documentHeightPx: Math.round(document.documentElement.scrollHeight),
    };
  });

  const elapsedMs = Date.now() - startedAt;
  console.log(JSON.stringify({ ...metrics, renderReadyMs: rowReadyMs, elapsedMs }, null, 2));
} finally {
  await browser.close();
}

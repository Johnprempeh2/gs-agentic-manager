#!/usr/bin/env node
// GRE-7851: the slowest test cases of a CI test job, as a markdown table for
// the GitHub job summary. Reads every vitest JSON report (--reporter=json) in
// a directory or the files named, and prints the N slowest test cases with
// file, test name and duration in ms.
//
//   node scripts/vitest-slowest.mjs <dir-or-file>... [--top 10] [--title "..."]
//
// Read-only output: it always exits 0. A missing, empty or unreadable report
// prints a one-line note instead of the table, so the job's result is decided
// by its tests alone.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// The JSON report files under each path (a directory is read one level deep).
export function listReports(paths) {
  const files = [];
  for (const p of paths) {
    if (!existsSync(p)) continue;
    if (statSync(p).isDirectory()) {
      for (const entry of readdirSync(p).sort()) {
        if (entry.endsWith(".json")) files.push(path.join(p, entry));
      }
    } else {
      files.push(p);
    }
  }
  return files;
}

// Every test case with a duration in one parsed vitest JSON report.
export function testCases(report, root = repoRoot) {
  const cases = [];
  for (const file of report?.testResults ?? []) {
    const name = typeof file?.name === "string" ? file.name : "";
    const relative = path.isAbsolute(name) ? path.relative(root, name).split(path.sep).join("/") : name;
    for (const test of file?.assertionResults ?? []) {
      if (typeof test?.duration !== "number" || !Number.isFinite(test.duration)) continue;
      cases.push({
        file: relative,
        name: test.fullName || [...(test.ancestorTitles ?? []), test.title].filter(Boolean).join(" > "),
        ms: test.duration,
      });
    }
  }
  return cases;
}

export function slowest(cases, top = 10) {
  return [...cases].sort((a, b) => b.ms - a.ms || a.file.localeCompare(b.file) || a.name.localeCompare(b.name)).slice(0, top);
}

// Table cells: no pipes or newlines, so one test is one row.
function cell(text) {
  return String(text).replace(/\|/g, "\\|").replace(/\s*\n\s*/g, " ");
}

export function renderTable(rows, { title = "10 slowest tests" } = {}) {
  return [
    `### ${title}`,
    "",
    "| # | File | Test | ms |",
    "| ---: | --- | --- | ---: |",
    ...rows.map((row, i) => `| ${i + 1} | ${cell(row.file)} | ${cell(row.name)} | ${Math.round(row.ms)} |`),
    "",
  ].join("\n");
}

export function summarise(paths, { top = 10, title = `${top} slowest tests` } = {}) {
  const reports = listReports(paths);
  const cases = [];
  let unreadable = 0;
  for (const file of reports) {
    try {
      cases.push(...testCases(JSON.parse(readFileSync(file, "utf8"))));
    } catch {
      unreadable += 1;
    }
  }
  if (cases.length === 0) {
    const why = reports.length === 0 ? "no vitest JSON report was written" : "the vitest JSON report has no timed tests";
    return `${title}: ${why} (${paths.join(", ") || "no path given"}).\n`;
  }
  const note = unreadable > 0 ? `${unreadable} of ${reports.length} reports could not be read.\n` : "";
  return renderTable(slowest(cases, top), { title }) + note;
}

function parseArgs(argv) {
  const paths = [];
  let top = 10;
  let title;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--top") top = Number(argv[++i]) || 10;
    else if (argv[i] === "--title") title = argv[++i];
    else paths.push(argv[i]);
  }
  return { paths, top, title: title ?? `${top} slowest tests` };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { paths, top, title } = parseArgs(process.argv.slice(2));
    process.stdout.write(summarise(paths, { top, title }));
  } catch (error) {
    process.stdout.write(`Slowest tests: could not be listed (${error?.message ?? error}).\n`);
  }
  process.exit(0);
}

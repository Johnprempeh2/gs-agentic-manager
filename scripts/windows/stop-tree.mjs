/**
 * stop-tree.mjs
 *
 * Ends a Windows process and everything it started, including what it starts
 * while it is being ended.
 *
 * Not taskkill /T /F alone: taskkill lists the tree once, then ends it children
 * first. The embedded PostgreSQL postmaster is still alive while its children
 * end, so it forks new ones (crash recovery's "startup", a new "io_worker")
 * that are not in taskkill's list. When the postmaster then ends, the new
 * child is left on its own and never exits: it keeps the inherited listen
 * socket and the shared memory, so the port still answers and the next start
 * fails (CI runs 52736240329 and 53132973490, GRE-10588).
 *
 * So: every pass lists all processes again and ends each one whose parent was
 * ever part of the tree. Windows does not re-parent an orphan, so a child whose
 * parent has already ended still names that parent and is still found. Passes
 * repeat until none of the tree is left, or the budget runs out.
 *
 * Windows reuses PIDs, so a member is its PID and its start time: a later
 * process that gets a member's PID is not the member, and neither are the
 * processes it starts.
 *
 * gsam.ps1 (Stop-Tree) does the same in PowerShell.
 */

import { spawnSync } from "node:child_process";

/**
 * @typedef {{ pid: number, parent: number, created: number }} ProcessRow
 *   created: start time in milliseconds (any clock, the same for every row)
 */

/**
 * Adds to `tree` (PID -> start time) every listed process that a member
 * started, until it stops growing.
 * @param {Map<number, number>} tree members ever seen (changed in place)
 * @param {ProcessRow[]} processes
 */
export function growTree(tree, processes) {
  const byPid = new Map(processes.map((row) => [row.pid, row]));
  const startedByMember = (row) => {
    if (!tree.has(row.parent)) return false;
    // A child starts after its parent. A process now holding the parent's PID
    // that is not the member started the child if it started before it.
    if (row.created < tree.get(row.parent)) return false;
    const holder = byPid.get(row.parent);
    return !holder || holder.created === tree.get(row.parent) || holder.created > row.created;
  };
  let grew = true;
  while (grew) {
    grew = false;
    for (const row of processes) {
      if (!tree.has(row.pid) && startedByMember(row)) {
        tree.set(row.pid, row.created);
        grew = true;
      }
    }
  }
  return tree;
}

/**
 * @param {number} rootPid
 * @param {{
 *   listProcesses?: () => ProcessRow[],
 *   kill?: (pid: number) => void,
 *   sleep?: (ms: number) => Promise<void>,
 *   passes?: number,
 *   pauseMs?: number,
 * }} [options]
 * @returns {Promise<{ left: number[] }>} PIDs of the tree still running after the last pass
 */
export async function stopTree(rootPid, options = {}) {
  const listProcesses = options.listProcesses ?? listWindowsProcesses;
  const kill = options.kill ?? killProcess;
  const sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const passes = options.passes ?? 10;
  const pauseMs = options.pauseMs ?? 1000;
  const tree = new Map();
  const aliveMembers = () => {
    const processes = listProcesses();
    if (tree.size === 0) {
      const root = processes.find((row) => row.pid === rootPid);
      if (!root) return [];
      tree.set(root.pid, root.created);
    }
    growTree(tree, processes);
    return processes.filter((row) => tree.get(row.pid) === row.created).map((row) => row.pid);
  };
  for (let pass = 0; pass < passes; pass++) {
    const alive = aliveMembers();
    if (alive.length === 0) return { left: [] };
    for (const pid of alive) kill(pid);
    await sleep(pauseMs);
  }
  return { left: aliveMembers() };
}

function listWindowsProcesses() {
  const result = spawnSync(
    "powershell",
    [
      "-NoProfile",
      "-Command",
      "Get-CimInstance Win32_Process | ForEach-Object { \"$($_.ProcessId)`t$($_.ParentProcessId)`t$(if ($_.CreationDate) { [int64]($_.CreationDate.ToFileTimeUtc() / 10000) } else { 0 })\" }",
    ],
    { encoding: "utf8" },
  );
  return (result.stdout ?? "")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const [pid, parent, created] = line.split("\t").map(Number);
      return { pid, parent, created };
    })
    .filter((row) => row.pid > 0);
}

// TerminateProcess on Windows; a process already gone or already ending is fine.
function killProcess(pid) {
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    // Gone already.
  }
}

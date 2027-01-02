import assert from "node:assert/strict";
import test from "node:test";

import { growTree, stopTree } from "./stop-tree.mjs";

// A fake Windows process table. The postmaster forks a replacement whenever one
// of its children ends while it is still alive (crash recovery's "startup", a
// new "io_worker"); the server starts a new postmaster when its postmaster ends.
// Orphans keep their parent's PID, as on Windows.
function fakeWindows() {
  let clock = 1000;
  let nextPid = 900;
  const rows = new Map();
  const names = new Map();
  const add = (pid, parent, name) => {
    rows.set(pid, { pid, parent, created: clock++ });
    names.set(pid, name);
    return pid;
  };
  add(1, 0, "services");
  add(50, 1, "explorer");
  add(100, 1, "cmd");
  add(200, 100, "node server");
  add(300, 200, "postmaster");
  for (const child of ["io_worker", "io_worker", "checkpointer", "backend", "backend"]) add(nextPid++, 300, child);
  const alive = (pid) => rows.has(pid);
  const kill = (pid) => {
    const row = rows.get(pid);
    if (!row) return;
    rows.delete(pid);
    if (names.get(row.parent) === "postmaster" && alive(row.parent)) add(nextPid++, row.parent, "io_worker");
    if (names.get(pid) === "postmaster" && alive(row.parent)) add(nextPid++, row.parent, "postmaster");
  };
  return {
    add,
    kill,
    alive,
    list: () => [...rows.values()].map((row) => ({ ...row })),
    killed: (pid) => !alive(pid),
  };
}

// What `taskkill /PID <root> /T /F` does: one list of the tree, children first.
function taskkillTree(windows, rootPid) {
  const tree = new Set([rootPid]);
  const order = [rootPid];
  for (let i = 0; i < order.length; i++) {
    for (const row of windows.list()) {
      if (row.parent === order[i] && !tree.has(row.pid)) {
        tree.add(row.pid);
        order.push(row.pid);
      }
    }
  }
  for (const pid of order.reverse()) windows.kill(pid);
}

const noWait = async () => {};

test("taskkill /T /F leaves a postgres child the postmaster forked during the stop (runs 52736240329, 53132973490)", () => {
  const windows = fakeWindows();
  taskkillTree(windows, 100);
  assert.ok(windows.killed(300), "postmaster ended");
  const orphans = windows.list().filter((row) => row.parent === 300);
  assert.ok(orphans.length > 0, "a child forked after taskkill listed the tree is left running");
});

test("stopTree ends the whole tree, including children forked while it ends", async () => {
  const windows = fakeWindows();
  const before = new Set(windows.list().map((row) => row.pid));
  const killed = [];
  // Children first, as taskkill does: every parent is still alive to fork a replacement.
  const listProcesses = () => windows.list().reverse();
  const kill = (pid) => {
    killed.push(pid);
    windows.kill(pid);
  };
  const { left } = await stopTree(100, { listProcesses, kill, sleep: noWait });
  assert.deepEqual(left, []);
  assert.ok(killed.some((pid) => !before.has(pid)), "a child forked during the stop was found and ended");
  const remaining = windows.list().map((row) => row.pid).sort((a, b) => a - b);
  assert.deepEqual(remaining, [1, 50], "only processes outside the tree are left");
});

test("a later process that reuses an ended member's PID is left alone, with its children", async () => {
  const windows = fakeWindows();
  let reused = false;
  const kill = (pid) => {
    windows.kill(pid);
    if (pid === 200 && !reused) {
      // Someone else's process gets the ended server's PID and starts a child.
      reused = true;
      windows.add(200, 50, "someone's editor");
      windows.add(777, 200, "someone's editor helper");
    }
  };
  await stopTree(100, { listProcesses: windows.list, kill, sleep: noWait });
  assert.ok(windows.alive(200), "the process now holding PID 200 still runs");
  assert.ok(windows.alive(777), "its child still runs");
});

test("growTree does not add a process that started before the member holding its parent's PID", () => {
  const tree = new Map([[10, 500]]);
  growTree(tree, [
    { pid: 11, parent: 10, created: 400 },
    { pid: 12, parent: 10, created: 600 },
  ]);
  assert.deepEqual([...tree.keys()].sort(), [10, 12]);
});

test("stopTree reports what is left when the budget runs out", async () => {
  const listProcesses = () => [{ pid: 5, parent: 1, created: 1 }];
  const { left } = await stopTree(5, { listProcesses, kill: () => {}, sleep: noWait, passes: 3 });
  assert.deepEqual(left, [5]);
});

test("stopTree does nothing when the root is already gone", async () => {
  const killed = [];
  const { left } = await stopTree(5, {
    listProcesses: () => [{ pid: 6, parent: 5, created: 1 }],
    kill: (pid) => killed.push(pid),
    sleep: noWait,
  });
  assert.deepEqual(left, []);
  assert.deepEqual(killed, []);
});

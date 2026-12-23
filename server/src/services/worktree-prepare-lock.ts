import path from "node:path";

// GRE-9588: two runs that started on one worktree within milliseconds both ran
// the prepare step (base refresh, `git reset --keep`, provision). One took
// git's `index.lock` and the other failed `setup_failed`. Prepare on one
// worktree path now runs one at a time in this process: a second run waits for
// the first to finish, up to WAIT_TIMEOUT_MS. Other worktree paths never wait.
// The wait covers a fresh `pnpm install` in the holder's provision step.
export const WORKTREE_PREPARE_LOCK_WAIT_TIMEOUT_MS = 10 * 60 * 1000;

export class WorktreePrepareLockTimeoutError extends Error {
  readonly worktreePath: string;
  readonly waitedMs: number;

  constructor(worktreePath: string, waitedMs: number) {
    super(
      `Timed out after ${Math.round(waitedMs / 1000)}s waiting for another run to finish preparing the git worktree at "${worktreePath}". Retry when that run has started.`,
    );
    this.name = "WorktreePrepareLockTimeoutError";
    this.worktreePath = worktreePath;
    this.waitedMs = waitedMs;
  }
}

// Each key maps to the promise that settles when the last queued holder for
// that worktree releases. A new caller chains behind it, so waiters run FIFO.
const queueTails = new Map<string, Promise<void>>();
let waitTimeoutOverrideMs: number | null = null;

/** Test-only seam for the wait limit. Pass null to restore the default. */
export function setWorktreePrepareLockWaitTimeoutForTests(timeoutMs: number | null) {
  waitTimeoutOverrideMs = timeoutMs;
}

export async function withWorktreePrepareLock<T>(worktreePath: string, prepare: () => Promise<T>): Promise<T> {
  const key = path.resolve(worktreePath);
  const previous = queueTails.get(key) ?? Promise.resolve();
  let release!: () => void;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = previous.then(() => released);
  queueTails.set(key, tail);
  // Drop the entry only once every holder up to this one is done and nobody
  // queued behind it. A waiter that times out releases its slot at once, so
  // the next waiter still follows the original holder, not this one.
  void tail.then(() => {
    if (queueTails.get(key) === tail) queueTails.delete(key);
  });

  const timeoutMs = waitTimeoutOverrideMs ?? WORKTREE_PREPARE_LOCK_WAIT_TIMEOUT_MS;
  const startedAt = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const acquired = await Promise.race([
    previous.then(() => true),
    new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), timeoutMs);
    }),
  ]);
  clearTimeout(timer);
  if (!acquired) {
    release();
    throw new WorktreePrepareLockTimeoutError(key, Date.now() - startedAt);
  }

  try {
    return await prepare();
  } finally {
    release();
  }
}

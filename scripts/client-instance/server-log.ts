// The instance's server.log: rotated on start and readable only by its owner
// (GRE-9025). Kept apart from client-instance.ts so it can be tested without a server.

import { chmodSync, existsSync, openSync, renameSync, rmSync, statSync } from "node:fs";

/** On start, a log over this size moves to server.log.1. */
export const LOG_MAX_BYTES = 50 * 1024 * 1024;
/** Old logs kept: server.log.1 (newest) to server.log.3. */
export const LOG_KEEP = 3;
const LOG_MODE = 0o600;

/**
 * Rotate the log when it is over maxBytes, make it and the old logs mode
 * 0600, and open it for append. Returns the file descriptor.
 */
export function openServerLog(file: string, maxBytes = LOG_MAX_BYTES, keep = LOG_KEEP): number {
  if (existsSync(file) && statSync(file).size > maxBytes) {
    rmSync(`${file}.${keep}`, { force: true });
    for (let i = keep - 1; i >= 1; i -= 1) {
      if (existsSync(`${file}.${i}`)) renameSync(`${file}.${i}`, `${file}.${i + 1}`);
    }
    renameSync(file, `${file}.1`);
  }
  for (let i = 1; i <= keep; i += 1) {
    if (existsSync(`${file}.${i}`)) chmodSync(`${file}.${i}`, LOG_MODE);
  }
  const fd = openSync(file, "a", LOG_MODE);
  // The mode above applies only to a new file; an old 644 log is made private here.
  chmodSync(file, LOG_MODE);
  return fd;
}

function describeBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** The `status` line for the log: its size, and the old logs kept. */
export function serverLogStatusLine(file: string, keep = LOG_KEEP): string {
  if (!existsSync(file)) return `server log: none at ${file}`;
  let old = 0;
  let oldCount = 0;
  for (let i = 1; i <= keep; i += 1) {
    if (!existsSync(`${file}.${i}`)) continue;
    old += statSync(`${file}.${i}`).size;
    oldCount += 1;
  }
  const rotated = oldCount ? `, ${oldCount} old (${describeBytes(old)})` : "";
  return `server log: ${describeBytes(statSync(file).size)}${rotated}; rotates on start when over ${describeBytes(LOG_MAX_BYTES)}`;
}

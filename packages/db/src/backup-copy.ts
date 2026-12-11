const DEFAULT_BACKUP_WRITE_BUFFER_BYTES = 1024 * 1024;

/** Keep COPY's backpressure bounded without one filesystem syscall per row.
 * PostgreSQL sends CopyData per tuple; awaiting a disk write for each small tuple
 * keeps its single snapshot/statement open while the client drains the table.
 * Buffer only one MiB, await each flush, and preserve native COPY bytes exactly.
 */
export async function writeDatabaseCopyStream(
  stream: AsyncIterable<Buffer | string>,
  write: (chunk: Buffer) => Promise<void>,
): Promise<void> {
  let chunks: Buffer[] = [];
  let bytes = 0;
  const flush = async () => {
    if (bytes === 0) return;
    await write(Buffer.concat(chunks, bytes));
    chunks = [];
    bytes = 0;
  };
  for await (const value of stream) {
    const chunk = Buffer.isBuffer(value) ? value : Buffer.from(value);
    if (bytes + chunk.length > DEFAULT_BACKUP_WRITE_BUFFER_BYTES) await flush();
    if (chunk.length >= DEFAULT_BACKUP_WRITE_BUFFER_BYTES) {
      await write(chunk);
    } else {
      chunks.push(chunk);
      bytes += chunk.length;
    }
  }
  await flush();
}

/** Call after a COPY ... TO STDOUT stream ends, before the session runs its
 * next statement. postgres.js pauses its socket when the COPY stream's buffer
 * is full and resumes it only from the stream's read(). If CopyDone arrives in
 * that same socket chunk, the stream ends with the socket still paused, and the
 * session's next statement never gets a reply (GRE-8253).
 */
export function resumeDatabaseCopySession(stream: AsyncIterable<Buffer | string>): void {
  if (Object.hasOwn(stream, "_read")) (stream as unknown as { _read: (size: number) => void })._read(0);
}

/** statement_timeout ends a slow statement on the server; it cannot end a wait
 * on the client. Fail the backup rather than wait for a reply that never comes.
 */
export async function withDatabaseCopyDeadline<T>(work: Promise<T>, timeoutMs: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${what} did not start within ${timeoutMs / 1000} s`)), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

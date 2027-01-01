import { createHash } from "node:crypto";
import { createServer, type Server, type Socket } from "node:net";

// Mirrors `credentialLeasePorts` in src/drivers/acpx/codex-credentials.ts. The
// credential tests compare it with the candidates on a real lease, so a change
// to the product hash cannot leave these fixtures guarding the wrong ports.
export function credentialLeasePorts(home: string): readonly number[] {
  const userScope =
    typeof process.getuid === "function" ? String(process.getuid()) : "win32";
  return credentialLeasePortsForScope(userScope, home);
}

export function credentialLeasePortsForScope(
  userScope: string,
  home: string,
): readonly number[] {
  const digest = createHash("sha256")
    .update("paperclip-managed-codex-lease-v2:")
    .update(userScope)
    .update("\0")
    .update(home)
    .digest();
  const start = digest.readUInt16BE(0) % 16_384;
  const step = (digest.readUInt16BE(2) | 1) % 16_384;
  return Array.from(
    { length: 3 },
    (_, index) => 49_152 + ((start + index * step) % 16_384),
  );
}

export async function listenSilently(
  port: number,
): Promise<{ close(): Promise<void> }> {
  const sockets = new Set<Socket>();
  const server: Server = createServer((socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    socket.pause();
  });
  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(
      {
        exclusive: true,
        host: "127.0.0.1",
        port,
      },
      resolveListen,
    );
  });
  return {
    async close(): Promise<void> {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolveClose, rejectClose) => {
        server.close((error) => {
          if (error) rejectClose(error);
          else resolveClose();
        });
      });
    },
  };
}

const MAX_FIXTURE_ATTEMPTS = 32;

/**
 * Prepare fixtures until one has every lease port of its homes free.
 *
 * Lease ports are hashed from the home path into 49152-65535. That overlaps
 * the Linux ephemeral range, where a closed client connection also keeps its
 * port for 60 seconds, so a random home can land on ports another test file
 * used. Only fixture preparation retries. All three ports must be free, so the
 * lease still reaches its quorum of two if one port is taken after this check;
 * losing two stays a visible failure of the production call.
 */
export async function fixtureWithFreeLeasePorts<T>(
  nextFixture: () => Promise<T>,
  leaseHomes: (fixture: T) => readonly string[],
): Promise<T> {
  for (let attempt = 0; attempt < MAX_FIXTURE_ATTEMPTS; attempt += 1) {
    const fixture = await nextFixture();
    if (await leasePortsAreFree(leaseHomes(fixture))) return fixture;
  }
  throw new Error(
    `No fixture home had free credential lease ports in ${MAX_FIXTURE_ATTEMPTS} attempts.`,
  );
}

async function leasePortsAreFree(homes: readonly string[]): Promise<boolean> {
  for (const port of new Set(homes.flatMap(credentialLeasePorts))) {
    try {
      await (await listenSilently(port)).close();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EADDRINUSE") return false;
      throw error;
    }
  }
  return true;
}

/**
 * Detects when the runtime exposure port ranges sit inside the operating
 * system's outbound (ephemeral) port range without being reserved (GRE-7956).
 *
 * Any outbound connection (git, npm, an API call) can be given a port from the
 * ephemeral range. A long-lived one (an SSE or websocket stream) can then hold
 * an exposure port for hours, and every runtime start on that port fails. The
 * app only warns: it never changes host settings.
 *
 * No I/O here — callers pass a `readFile` that returns `null` when a file
 * cannot be read, so the check is safe to run in the CLI, the server and tests.
 */

import {
  RUNTIME_EXPOSURE_APP_PORT_MAX,
  RUNTIME_EXPOSURE_APP_PORT_MIN,
  RUNTIME_EXPOSURE_HMR_PORT_MAX,
  RUNTIME_EXPOSURE_HMR_PORT_MIN,
} from "./ports.js";

export interface PortRange {
  min: number;
  max: number;
}

export const LINUX_IP_LOCAL_PORT_RANGE_PATH = "/proc/sys/net/ipv4/ip_local_port_range";
export const LINUX_IP_LOCAL_RESERVED_PORTS_PATH = "/proc/sys/net/ipv4/ip_local_reserved_ports";

/** macOS default for `net.inet.ip.portrange.first`/`last` (IANA dynamic range). */
export const MACOS_DEFAULT_EPHEMERAL_PORT_RANGE: PortRange = { min: 49152, max: 65535 };

export const RUNTIME_EXPOSURE_PORT_RANGES: readonly PortRange[] = [
  { min: RUNTIME_EXPOSURE_APP_PORT_MIN, max: RUNTIME_EXPOSURE_APP_PORT_MAX },
  { min: RUNTIME_EXPOSURE_HMR_PORT_MIN, max: RUNTIME_EXPOSURE_HMR_PORT_MAX },
];

export const RUNTIME_EXPOSURE_SYSCTL_CONF_PATH = "/etc/sysctl.d/90-gsam-runtime-exposure-ports.conf";

function isPort(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= 65535;
}

function parsePort(text: string): number | null {
  if (!/^\d+$/.test(text)) return null;
  const value = Number(text);
  return isPort(value) ? value : null;
}

export function formatPortRange(range: PortRange): string {
  return range.min === range.max ? String(range.min) : `${range.min}-${range.max}`;
}

/** Parse `/proc/sys/net/ipv4/ip_local_port_range` ("32768\t60999\n"). */
export function parseLinuxEphemeralPortRange(text: string): PortRange | null {
  const parts = text.trim().split(/\s+/);
  if (parts.length !== 2) return null;
  const min = parsePort(parts[0]!);
  const max = parsePort(parts[1]!);
  if (min === null || max === null || min > max) return null;
  return { min, max };
}

/**
 * Parse `/proc/sys/net/ipv4/ip_local_reserved_ports` ("" or "8080,42000-42999").
 * Returns `null` when any entry is malformed so a bad read never hides a warning
 * by being treated as "reserved".
 */
export function parseLinuxReservedPorts(text: string): PortRange[] | null {
  const trimmed = text.trim();
  if (trimmed.length === 0) return [];
  const ranges: PortRange[] = [];
  for (const entry of trimmed.split(",")) {
    const [rawMin, rawMax, extra] = entry.trim().split("-");
    if (extra !== undefined) return null;
    const min = parsePort(rawMin ?? "");
    const max = rawMax === undefined ? min : parsePort(rawMax);
    if (min === null || max === null || min > max) return null;
    ranges.push({ min, max });
  }
  return ranges;
}

function intersect(a: PortRange, b: PortRange): PortRange | null {
  const min = Math.max(a.min, b.min);
  const max = Math.min(a.max, b.max);
  return min <= max ? { min, max } : null;
}

function subtract(range: PortRange, removed: readonly PortRange[]): PortRange[] {
  let remaining: PortRange[] = [range];
  for (const cut of removed) {
    remaining = remaining.flatMap((part) => {
      if (!intersect(part, cut)) return [part];
      const pieces: PortRange[] = [];
      if (part.min < cut.min) pieces.push({ min: part.min, max: cut.min - 1 });
      if (part.max > cut.max) pieces.push({ min: cut.max + 1, max: part.max });
      return pieces;
    });
  }
  return remaining;
}

/**
 * The parts of the exposure ranges that an outbound connection can take: inside
 * the ephemeral range and not reserved. Empty means no overlap.
 */
export function findUnreservedEphemeralOverlap(
  ephemeral: PortRange,
  reserved: readonly PortRange[],
  exposureRanges: readonly PortRange[] = RUNTIME_EXPOSURE_PORT_RANGES,
): PortRange[] {
  return exposureRanges.flatMap((range) => {
    const inside = intersect(range, ephemeral);
    return inside ? subtract(inside, reserved) : [];
  });
}

/**
 * The value for `net.ipv4.ip_local_reserved_ports` that keeps the host's
 * existing reservations and adds the exposure ranges. `sysctl -w` replaces the
 * whole list, so dropping the existing entries would undo someone else's fix.
 */
export function buildLinuxReservedPortsValue(
  existing: readonly PortRange[],
  exposureRanges: readonly PortRange[] = RUNTIME_EXPOSURE_PORT_RANGES,
): string {
  const sorted = [...existing, ...exposureRanges].sort((a, b) => a.min - b.min);
  const merged: PortRange[] = [];
  for (const range of sorted) {
    const last = merged[merged.length - 1];
    if (last && range.min <= last.max + 1) {
      last.max = Math.max(last.max, range.max);
    } else {
      merged.push({ ...range });
    }
  }
  return merged.map(formatPortRange).join(",");
}

export type RuntimeExposureEphemeralOverlapReport =
  | { status: "ok" }
  | { status: "unknown" }
  | {
      status: "overlap";
      platform: "linux" | "darwin";
      ephemeral: PortRange;
      unreserved: PortRange[];
      message: string;
      /** Linux only: the command that reserves the ranges, and how to keep it. */
      fix: { command: string; persist: string } | null;
    };

/**
 * Check the host's outbound port range against the exposure ranges. Linux reads
 * the two `/proc` files; macOS uses its default range and cannot reserve ports.
 * Unreadable or malformed files and other platforms report "unknown" — no
 * warning, no throw.
 */
export function evaluateRuntimeExposureEphemeralOverlap(input: {
  platform: string;
  readFile: (path: string) => string | null;
  exposureRanges?: readonly PortRange[];
}): RuntimeExposureEphemeralOverlapReport {
  const exposureRanges = input.exposureRanges ?? RUNTIME_EXPOSURE_PORT_RANGES;

  if (input.platform === "darwin") {
    const ephemeral = MACOS_DEFAULT_EPHEMERAL_PORT_RANGE;
    const unreserved = findUnreservedEphemeralOverlap(ephemeral, [], exposureRanges);
    if (unreserved.length === 0) return { status: "ok" };
    return {
      status: "overlap",
      platform: "darwin",
      ephemeral,
      unreserved,
      message:
        `Runtime exposure ports ${unreserved.map(formatPortRange).join(", ")} are inside the macOS ` +
        `outbound port range ${formatPortRange(ephemeral)}. An outbound connection can hold one and ` +
        "make a runtime start on that port fail. macOS cannot reserve ports, so there is no fix to apply.",
      fix: null,
    };
  }

  if (input.platform !== "linux") return { status: "unknown" };

  const rangeText = safeRead(input.readFile, LINUX_IP_LOCAL_PORT_RANGE_PATH);
  const reservedText = safeRead(input.readFile, LINUX_IP_LOCAL_RESERVED_PORTS_PATH);
  const ephemeral = rangeText === null ? null : parseLinuxEphemeralPortRange(rangeText);
  const reserved = reservedText === null ? null : parseLinuxReservedPorts(reservedText);
  if (!ephemeral || !reserved) return { status: "unknown" };

  const unreserved = findUnreservedEphemeralOverlap(ephemeral, reserved, exposureRanges);
  if (unreserved.length === 0) return { status: "ok" };

  const value = buildLinuxReservedPortsValue(reserved, exposureRanges);
  return {
    status: "overlap",
    platform: "linux",
    ephemeral,
    unreserved,
    message:
      `Runtime exposure ports ${unreserved.map(formatPortRange).join(", ")} are inside the Linux ` +
      `outbound port range ${formatPortRange(ephemeral)} and are not reserved. An outbound connection ` +
      "can hold one and make a runtime start on that port fail.",
    fix: {
      command: `sudo sysctl -w net.ipv4.ip_local_reserved_ports=${value}`,
      persist:
        `echo 'net.ipv4.ip_local_reserved_ports=${value}' | ` +
        `sudo tee ${RUNTIME_EXPOSURE_SYSCTL_CONF_PATH}`,
    },
  };
}

function safeRead(readFile: (path: string) => string | null, path: string): string | null {
  try {
    return readFile(path);
  } catch {
    return null;
  }
}

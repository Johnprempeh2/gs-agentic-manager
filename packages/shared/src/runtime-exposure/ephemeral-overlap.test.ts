import { describe, expect, it } from "vitest";
import {
  LINUX_IP_LOCAL_PORT_RANGE_PATH,
  LINUX_IP_LOCAL_RESERVED_PORTS_PATH,
  buildLinuxReservedPortsValue,
  evaluateRuntimeExposureEphemeralOverlap,
  findUnreservedEphemeralOverlap,
  parseLinuxEphemeralPortRange,
  parseLinuxReservedPorts,
} from "./ephemeral-overlap.js";

const LINUX_DEFAULT = { min: 32768, max: 60999 };
const EXPOSURE = [
  { min: 42000, max: 42999 },
  { min: 52000, max: 52999 },
];

function linuxHost(files: Record<string, string | null>) {
  return (path: string) => files[path] ?? null;
}

describe("findUnreservedEphemeralOverlap", () => {
  it("reports both exposure ranges when they overlap and nothing is reserved", () => {
    expect(findUnreservedEphemeralOverlap(LINUX_DEFAULT, [], EXPOSURE)).toEqual(EXPOSURE);
  });

  it("reports nothing when the overlap is fully reserved", () => {
    expect(findUnreservedEphemeralOverlap(LINUX_DEFAULT, EXPOSURE, EXPOSURE)).toEqual([]);
    expect(findUnreservedEphemeralOverlap(LINUX_DEFAULT, [{ min: 40000, max: 60000 }], EXPOSURE)).toEqual([]);
  });

  it("reports only the unreserved parts when the overlap is partly reserved", () => {
    expect(
      findUnreservedEphemeralOverlap(
        LINUX_DEFAULT,
        [{ min: 42000, max: 42999 }, { min: 52100, max: 52199 }],
        EXPOSURE,
      ),
    ).toEqual([
      { min: 52000, max: 52099 },
      { min: 52200, max: 52999 },
    ]);
  });

  it("reports nothing when the ephemeral range does not reach the exposure ranges", () => {
    expect(findUnreservedEphemeralOverlap({ min: 60001, max: 65000 }, [], EXPOSURE)).toEqual([]);
  });

  it("clips to the ephemeral range (macOS default covers only HMR)", () => {
    expect(findUnreservedEphemeralOverlap({ min: 49152, max: 65535 }, [], EXPOSURE)).toEqual([
      { min: 52000, max: 52999 },
    ]);
  });
});

describe("proc parsers", () => {
  it("parses the port range file", () => {
    expect(parseLinuxEphemeralPortRange("32768\t60999\n")).toEqual(LINUX_DEFAULT);
    expect(parseLinuxEphemeralPortRange("")).toBeNull();
    expect(parseLinuxEphemeralPortRange("60999 32768")).toBeNull();
    expect(parseLinuxEphemeralPortRange("abc def")).toBeNull();
  });

  it("parses the reserved ports file", () => {
    expect(parseLinuxReservedPorts("\n")).toEqual([]);
    expect(parseLinuxReservedPorts("8080,42000-42999\n")).toEqual([
      { min: 8080, max: 8080 },
      { min: 42000, max: 42999 },
    ]);
    expect(parseLinuxReservedPorts("42000-41000")).toBeNull();
    expect(parseLinuxReservedPorts("1-2-3")).toBeNull();
    expect(parseLinuxReservedPorts("x")).toBeNull();
  });

  it("keeps existing reservations in the fix value", () => {
    expect(buildLinuxReservedPortsValue([], EXPOSURE)).toBe("42000-42999,52000-52999");
    expect(buildLinuxReservedPortsValue([{ min: 8080, max: 8080 }, { min: 42500, max: 43100 }], EXPOSURE)).toBe(
      "8080,42000-43100,52000-52999",
    );
  });
});

describe("evaluateRuntimeExposureEphemeralOverlap", () => {
  it("warns on a default Linux host and gives the sysctl fix", () => {
    const report = evaluateRuntimeExposureEphemeralOverlap({
      platform: "linux",
      readFile: linuxHost({
        [LINUX_IP_LOCAL_PORT_RANGE_PATH]: "32768\t60999\n",
        [LINUX_IP_LOCAL_RESERVED_PORTS_PATH]: "\n",
      }),
    });
    expect(report.status).toBe("overlap");
    if (report.status !== "overlap") return;
    expect(report.message).toContain("42000-42999, 52000-52999");
    expect(report.message).toContain("32768-60999");
    expect(report.fix?.command).toBe(
      "sudo sysctl -w net.ipv4.ip_local_reserved_ports=42000-42999,52000-52999",
    );
    expect(report.fix?.persist).toContain("/etc/sysctl.d/");
  });

  it("is ok on a Linux host that reserves the ranges", () => {
    expect(
      evaluateRuntimeExposureEphemeralOverlap({
        platform: "linux",
        readFile: linuxHost({
          [LINUX_IP_LOCAL_PORT_RANGE_PATH]: "32768\t60999\n",
          [LINUX_IP_LOCAL_RESERVED_PORTS_PATH]: "42000-42999,52000-52999\n",
        }),
      }),
    ).toEqual({ status: "ok" });
  });

  it("does not warn or throw when a /proc file is unreadable", () => {
    expect(
      evaluateRuntimeExposureEphemeralOverlap({
        platform: "linux",
        readFile: linuxHost({ [LINUX_IP_LOCAL_PORT_RANGE_PATH]: "32768\t60999\n" }),
      }),
    ).toEqual({ status: "unknown" });
    expect(
      evaluateRuntimeExposureEphemeralOverlap({
        platform: "linux",
        readFile: () => {
          throw new Error("EACCES");
        },
      }),
    ).toEqual({ status: "unknown" });
  });

  it("warns on macOS without a reserve fix", () => {
    const report = evaluateRuntimeExposureEphemeralOverlap({ platform: "darwin", readFile: () => null });
    expect(report.status).toBe("overlap");
    if (report.status !== "overlap") return;
    expect(report.unreserved).toEqual([{ min: 52000, max: 52999 }]);
    expect(report.fix).toBeNull();
  });

  it("stays quiet on other platforms", () => {
    expect(evaluateRuntimeExposureEphemeralOverlap({ platform: "win32", readFile: () => null })).toEqual({
      status: "unknown",
    });
  });
});

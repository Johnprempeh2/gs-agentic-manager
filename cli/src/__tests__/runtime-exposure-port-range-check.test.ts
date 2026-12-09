import { describe, expect, it } from "vitest";
import { runtimeExposurePortRangeChecks } from "../checks/runtime-exposure-port-range-check.js";

const RANGE_PATH = "/proc/sys/net/ipv4/ip_local_port_range";
const RESERVED_PATH = "/proc/sys/net/ipv4/ip_local_reserved_ports";

function linux(reserved: string | null) {
  return {
    platform: "linux",
    readFile: (filePath: string) =>
      filePath === RANGE_PATH ? "32768\t60999\n" : filePath === RESERVED_PATH ? reserved : null,
  };
}

describe("runtimeExposurePortRangeChecks (GRE-7956)", () => {
  it("warns with the sysctl fix on a Linux host with the default range", () => {
    const results = runtimeExposurePortRangeChecks(linux("\n"));
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ name: "Runtime exposure ports", status: "warn", canRepair: false });
    expect(results[0]!.repairHint).toContain(
      "sudo sysctl -w net.ipv4.ip_local_reserved_ports=42000-42999,52000-52999",
    );
    expect(results[0]!.repairHint).toContain("/etc/sysctl.d/");
  });

  it("prints nothing when the ports are reserved", () => {
    expect(runtimeExposurePortRangeChecks(linux("42000-42999,52000-52999\n"))).toEqual([]);
  });

  it("prints nothing when /proc cannot be read", () => {
    expect(runtimeExposurePortRangeChecks(linux(null))).toEqual([]);
  });

  it("warns on macOS without a fix line", () => {
    const results = runtimeExposurePortRangeChecks({ platform: "darwin", readFile: () => null });
    expect(results).toHaveLength(1);
    expect(results[0]!.message).toContain("52000-52999");
    expect(results[0]!.repairHint).toBeUndefined();
  });
});

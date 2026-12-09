import { describe, expect, it } from "vitest";
import { inspectRuntimeExposurePortRange } from "./runtime-exposure-port-range-health.js";

function linux(reserved: string) {
  return {
    platform: "linux",
    readFile: (filePath: string) =>
      filePath.endsWith("ip_local_port_range") ? "32768\t60999\n" : reserved,
  };
}

describe("inspectRuntimeExposurePortRange (GRE-7956)", () => {
  it("returns one warning with the fix on a default Linux host", () => {
    const warnings = inspectRuntimeExposurePortRange(linux(""));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]!.code).toBe("runtime_exposure_ports_in_ephemeral_range");
    expect(warnings[0]!.message).toContain(
      "sudo sysctl -w net.ipv4.ip_local_reserved_ports=42000-42999,52000-52999",
    );
  });

  it("returns nothing when the ports are reserved", () => {
    expect(inspectRuntimeExposurePortRange(linux("42000-42999,52000-52999"))).toEqual([]);
  });
});

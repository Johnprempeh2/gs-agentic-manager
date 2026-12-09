import fs from "node:fs";
import { evaluateRuntimeExposureEphemeralOverlap } from "@greatstone/shared";
import type { CheckResult } from "./index.js";

function readFileOrNull(filePath: string): string | null {
  try {
    return fs.readFileSync(filePath, "utf8");
  } catch {
    return null;
  }
}

/**
 * GRE-7956: warn when the runtime exposure ports sit in the OS outbound port
 * range without being reserved. Returns no result when there is nothing to say,
 * so a host with the ports reserved prints nothing. Never changes host settings.
 */
export function runtimeExposurePortRangeChecks(
  input: { platform?: string; readFile?: (filePath: string) => string | null } = {},
): CheckResult[] {
  const report = evaluateRuntimeExposureEphemeralOverlap({
    platform: input.platform ?? process.platform,
    readFile: input.readFile ?? readFileOrNull,
  });
  if (report.status !== "overlap") return [];
  return [
    {
      name: "Runtime exposure ports",
      status: "warn",
      message: report.message,
      canRepair: false,
      ...(report.fix
        ? { repairHint: `Reserve them: ${report.fix.command}\n  Keep it after reboot: ${report.fix.persist}` }
        : {}),
    },
  ];
}

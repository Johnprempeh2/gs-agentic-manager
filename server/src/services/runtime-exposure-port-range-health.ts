import fs from "node:fs";
import { evaluateRuntimeExposureEphemeralOverlap } from "@greatstone/shared";

export interface RuntimeExposurePortRangeWarning {
  code: "runtime_exposure_ports_in_ephemeral_range";
  message: string;
}

function readFileOrNull(filePath: string): string | null {
  try {
    return fs.readFileSync(filePath, "utf8");
  } catch {
    return null;
  }
}

/**
 * GRE-7956: the runtime exposure ports sit in the OS outbound port range unless
 * the host reserves them. A long-lived outbound connection can then hold one and
 * fail every start on it. Warn only; the app never changes host settings.
 */
export function inspectRuntimeExposurePortRange(
  input: { platform?: string; readFile?: (filePath: string) => string | null } = {},
): RuntimeExposurePortRangeWarning[] {
  const report = evaluateRuntimeExposureEphemeralOverlap({
    platform: input.platform ?? process.platform,
    readFile: input.readFile ?? readFileOrNull,
  });
  if (report.status !== "overlap") return [];
  const fix = report.fix
    ? ` Reserve them: ${report.fix.command}. Keep it after reboot: ${report.fix.persist}.`
    : "";
  return [{ code: "runtime_exposure_ports_in_ephemeral_range", message: `${report.message}${fix}` }];
}

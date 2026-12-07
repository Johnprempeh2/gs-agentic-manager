/**
 * The board control panel graduated (GRE-7701): a stored `enableStrategyBoard`
 * value is ignored. A managed config pin (a client edition) is what still turns
 * it off, so the "switch off" tests turn it off that way. Strategy is pinned on
 * so that only the Board goes off (a managed install reads Strategy off unpinned).
 */
export function setManagedBoardSwitch(on: boolean): void {
  if (on) {
    delete process.env.GSAM_MANAGED_CONFIG;
    return;
  }
  process.env.GSAM_MANAGED_CONFIG = JSON.stringify({
    v: 1,
    mode: "cloud",
    catalogVersion: "test",
    features: { enableStrategy: true, enableStrategyBoard: false },
    plugins: { autoInstall: [] },
  });
}

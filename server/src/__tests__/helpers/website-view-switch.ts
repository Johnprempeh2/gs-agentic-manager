/**
 * The Website view graduated (GRE-7702): a stored `enableWebsiteView` value is
 * ignored. A client install without the signed key (GRE-2346) is what still
 * turns it off, so the "switch off" tests turn it off that way: a managed
 * config and no entitlement runtime, so no document can grant the key.
 */
export function setWebsiteViewSwitch(on: boolean): void {
  if (on) {
    delete process.env.GSAM_MANAGED_CONFIG;
    return;
  }
  process.env.GSAM_MANAGED_CONFIG = JSON.stringify({
    v: 1,
    mode: "cloud",
    catalogVersion: "test",
    features: {},
    plugins: { autoInstall: [] },
  });
}

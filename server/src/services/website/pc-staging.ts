// Staging on the PC (John, 6 Dec 2026): "can staging be just hosted on the GSAM PC, but visible through all the
// devices? That way when I click deploy it is only one deploy that goes to live."
//
// When GSAM_WEBSITE_STAGING_URL is set (the tailnet address of the copy the PC runs, for example
// https://gsam.tail83d26c.ts.net:5180), greatstoneint.com's staging is that copy, not the Netlify staging site:
// - the staging watch stops asking for Netlify staging uploads (each was a 15-credit production deploy);
// - the PC copy runs main and reads the approved content from GSAM (GET .../staging-release), free;
// - Deploy is always Deploy straight to live: one Netlify build of main with the same approved content;
// - a release's shared stylesheet and footer follow main's code, read from the PC copy's /_chrome.json.
// Unset, everything works as before.

/**
 * John, 6 Dec: the In development preview, Open development site and Compare show the PC copy, not the Netlify editor
 * alias. A site's own In development address (devPreviewUrl) still wins; this fills it only for the public site.
 */
export function pcDevPreviewUrl(site: { netlifySiteId: string | null; devPreviewUrl: string | null }, publicNetlifySiteId: string, env: NodeJS.ProcessEnv = process.env): string | null {
  if (site.devPreviewUrl) return site.devPreviewUrl;
  const pc = site.netlifySiteId === publicNetlifySiteId ? pcStagingUrl(env) : null;
  return pc ? `${pc}/` : null;
}

export function pcStagingUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const raw = env.GSAM_WEBSITE_STAGING_URL?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return null;
    return url.origin;
  } catch {
    return null;
  }
}

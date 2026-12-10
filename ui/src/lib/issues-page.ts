import { ISSUES_LIST_PATH } from "./issues-list-path";

type IssuesPageModule = typeof import("../pages/Issues");

let loadedModule: IssuesPageModule | undefined;
let pending: Promise<unknown> | null = null;

/**
 * The Tasks page (list and board) is its own download. On a cold /issues URL
 * the route used to ask for it only once the app had booted, then suspend on
 * it: React showed the route fallback and held the page a further 300 ms after
 * the code arrived (GRE-8192). Starting the load at boot, and handing the
 * route the loaded module, renders the board without that stop.
 */
export const loadIssuesPage = () =>
  import("../pages/Issues").then((module) => (loadedModule = module));

/** The page module once a load has finished, so the route can render without suspending. */
export const loadedIssuesPage = () => loadedModule;

export function preloadIssuesPage(): void {
  if (import.meta.env.MODE === "test") return;
  pending ??= loadIssuesPage().catch(() => {
    // A failed preload is retried by the route itself.
    pending = null;
  });
}

/** A cold Tasks URL starts the page code while the app boots. */
export function preloadColdIssuesPage(location: Pick<Location, "pathname">): boolean {
  if (!ISSUES_LIST_PATH.test(location.pathname)) return false;
  preloadIssuesPage();
  return true;
}

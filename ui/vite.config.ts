import path from "path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { createUiDevWatchOptions } from "./src/lib/vite-watch";
import { createApiProxy } from "./src/lib/vite-api-proxy";
import { serviceWorkerBuildIdPlugin } from "./src/lib/vite-sw-build-id";
import { buildInfoPlugin, readBrowserBuildCommit } from "./src/lib/vite-build-commit";
import { precompressAssetsPlugin } from "./src/lib/vite-precompress";
import { routePreloadPlugin } from "./src/lib/vite-route-preload";
import { earlyFetchPlugin } from "./src/lib/vite-early-fetch";
import { ISSUE_DETAIL_PATH } from "./src/lib/issue-detail-path";
import { ISSUES_LIST_PATH } from "./src/lib/issues-list-path";
import { ISSUE_COMMENT_PAGE_SIZE } from "./src/lib/optimistic-issue-comments";
import { isLoopbackHost, resolveDevServerHost } from "./src/lib/dev-server-host.mjs";

// GSAM_UI_API_TARGET points the dev UI at another server (for example the
// preview on :3200) instead of live on :3100.
const apiProxy = createApiProxy(process.env.GSAM_UI_API_TARGET || undefined);
const buildCommit = readBrowserBuildCommit(__dirname);
// The dev and preview servers listen on loopback; GSAM_DEV_HOST opts in to
// another address (for example 0.0.0.0 to open `pnpm dev:mobile` from a phone).
// The main server loads this config in middleware mode and passes its own
// host, so this does not change where it listens.
const devServerHost = resolveDevServerHost(process.env.GSAM_DEV_HOST);

export default defineConfig(({ mode }) => ({
  define: {
    __GSAM_BUILD_COMMIT__: JSON.stringify(buildCommit),
  },
  plugins: [
    react(), tailwindcss(), serviceWorkerBuildIdPlugin(), buildInfoPlugin(buildCommit), precompressAssetsPlugin(),
    // The first requests every page makes, and a task URL's own, start as the
    // HTML is parsed rather than after the app's code has run (GRE-8208). The
    // URLs match what lib/issueDetailCache and api/companies-query ask for.
    earlyFetchPlugin(
      ["/api/auth/get-session", "/api/health", "/api/companies?scope=accessible"],
      [
        {
          path: ISSUE_DETAIL_PATH,
          fetches: [
            "/api/issues/$1",
            `/api/issues/$1/comments?order=desc&limit=${ISSUE_COMMENT_PAGE_SIZE}`,
            "/api/issues/$1/interactions",
            "/api/issues/$1/attachments",
          ],
          plainOnly: ["/api/issues/$1/tree"],
        },
      ],
    ),
    routePreloadPlugin([
      { page: "/src/pages/IssueDetail.tsx", path: ISSUE_DETAIL_PATH },
      // The Tasks board is the other S2 screen: start its page code at t=0 too (GRE-8192).
      { page: "/src/pages/Issues.tsx", path: ISSUES_LIST_PATH },
    ]),
  ],
  build: {
    minify: "esbuild",
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              // Left alone, each icon is its own file per set of pages using it:
              // a cold task URL fetched ~140 icon files of under 4 KB, six at a
              // time over HTTP/1.1 (GRE-3611). Grouped by the pages that use them,
              // small groups merged, so a page still loads only its own icons.
              name: "icons",
              test: /node_modules[\\/]lucide-react[\\/]/,
              entriesAware: true,
              entriesAwareMergeThreshold: 30_000,
            },
            {
              // Everything the app imports at boot, in one file instead of about
              // 60: a cold open fetched them six at a time before anything could
              // run (GRE-8208). Taken first (priority), so a helper the boot shares
              // with a page stays here and the page's own files stay small. A
              // group over the pages' shared helpers was tried and dropped: it
              // folded other pages' code into the board and the Agents page.
              name: "boot",
              tags: ["$initial"],
              priority: 10,
            },
          ],
        },
      },
    },
  },
  esbuild:
    mode === "production"
      ? {
          // React's component trace uses function names. Keep those useful in
          // error reports without publishing source maps or page context.
          keepNames: true,
          drop: ["console", "debugger"],
          legalComments: "none",
        }
      : undefined,
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      lexical: path.resolve(__dirname, "./node_modules/lexical/dist/Lexical.mjs"),
    },
  },
  server: {
    host: devServerHost,
    port: 5173,
    watch: createUiDevWatchOptions(process.cwd()),
    proxy: apiProxy,
  },
  preview: {
    port: 3101,
    host: devServerHost,
    // Any Host header (such as <host>.ts.net) only when opened up for another
    // device; on loopback Vite's default host check stays on.
    ...(isLoopbackHost(devServerHost) ? {} : { allowedHosts: true as const }),
    proxy: apiProxy,
  },
}));

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import type { WebsiteProductionStatus, WebsiteSite } from "@greatstone/shared";
import { websiteModuleApi } from "../../api/website";
import { formatClockTime, formatShortDate } from "../../lib/utils";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { errorStateMessage } from "../ErrorState";

// Staging on the PC (John, 6 Dec 2026): "we don't even need a deploy to staging button. Every feature automatically
// goes there. We have a list of all the features that are in local staging. And then there's just one deploy to live
// button with a list of the things that it's incorporating. And ideally a screenshot to show it where possible."
// The PC copy runs main with the approved content, free and on the tailnet. Deploy to live is one Netlify build of
// exactly that: main's head plus the approved content (the website's Deploy straight to live).

const short = (sha: string) => sha.slice(0, 7);
const when = (at: string | null) => (at ? `${formatShortDate(at)} ${formatClockTime(at)}` : "");

/** "Consultancy (/consultancy)" → "/consultancy"; null when the name carries no path. */
export function pagePath(name: string) {
  const match = /\((\/[^)]*)\)$/.exec(name);
  return match ? match[1]! : null;
}

/** Everything Deploy to live would ship, as the list on the panel and the confirm. */
export function shipList(status: WebsiteProductionStatus) {
  const code = status.direct.commits.map((c) => ({ key: c.sha, label: c.title, detail: short(c.sha) }));
  const pages = status.direct.approved.pages.map((name) => ({ key: `page:${name}`, label: name, path: pagePath(name) }));
  const entries = status.direct.approved.entries.map((name) => ({ key: `entry:${name}`, label: name }));
  return { code, pages, entries, total: code.length + pages.length + entries.length };
}

// A desktop-width page shrunk to the card: 1000 by 700 at 16 percent fills the 160 by 112 picture.
const FRAME_STYLE = { width: 1000, height: 700, transform: "scale(0.16)" } as const;

function PagePicture({ base, path, label }: { base: string; path: string; label: string }) {
  // A live picture of the page on PC staging: the real page, scaled down, not clickable. Opens full size in a new tab.
  return (
    <a href={`${base}${path}`} target="_blank" rel="noreferrer" className="group block w-40 shrink-0 space-y-1" title={`Open ${path} on staging`}>
      <div className="relative h-28 w-40 overflow-hidden rounded-md border border-border bg-muted">
        <iframe
          src={`${base}${path}`}
          title={`Staging picture of ${label}`}
          loading="lazy"
          tabIndex={-1}
          aria-hidden
          sandbox="allow-scripts allow-same-origin"
          className="pointer-events-none absolute left-0 top-0 origin-top-left"
          style={FRAME_STYLE}
        />
      </div>
      <p className="truncate text-xs text-muted-foreground group-hover:text-foreground">{path}</p>
    </a>
  );
}

export function PcStagingDeploy({ companyId, site, status, onStarted, running }: {
  companyId: string; site: WebsiteSite; status: WebsiteProductionStatus; onStarted: () => void; running: boolean;
}) {
  const queryClient = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const url = status.pcStaging!.url;
  const list = shipList(status);
  const deploy = useMutation({
    mutationFn: () => websiteModuleApi.deployDirect(companyId, site.id, status.direct.main!.sha),
    onSuccess: () => { setConfirm(false); onStarted(); void queryClient.invalidateQueries(); },
  });
  const ready = status.workflowReady && status.direct.supported && !running && !!status.direct.main && list.total > 0;
  const reason = running ? "A Deploy or Roll back is running."
    : !status.workflowReady ? "Deploy is not set up in GitHub yet."
      : !status.direct.supported ? "The website does not take this kind of Deploy yet."
        : list.total === 0 ? "Nothing is waiting: live matches staging." : null;
  const pictures = list.pages.filter((p) => p.path);

  return (
    <div className="space-y-3" data-testid="website-pc-staging">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1 rounded-md border border-border p-2 text-xs">
          <p className="font-medium text-foreground">Staging (on the PC)</p>
          <a href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
            {url.replace(/^https:\/\//, "")}<ExternalLink className="size-3" aria-hidden />
          </a>
          <p className="text-muted-foreground">Every merge and every approval shows here within a minute or two. Free, and only on your Tailscale devices.</p>
          {status.direct.main ? <p className="text-muted-foreground">Code <span className="font-mono">{short(status.direct.main.sha)}</span> {status.direct.main.title}</p> : null}
        </div>
        <div className="space-y-1 rounded-md border border-border p-2 text-xs">
          <p className="font-medium text-foreground">Live (public site)</p>
          <a href={status.live.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
            {status.live.url.replace(/^https:\/\//, "")}<ExternalLink className="size-3" aria-hidden />
          </a>
          {status.live.commit ? <p className="text-muted-foreground">Code <span className="font-mono">{short(status.live.commit)}</span>{status.live.publishedAt ? `, deployed ${when(status.live.publishedAt)}` : ""}</p> : null}
        </div>
      </div>

      <div className="space-y-2 text-xs" data-testid="website-ship-list">
        <p className="font-medium text-foreground">{list.total === 0 ? "Nothing is waiting: live matches staging." : `On staging, not live yet (${list.total})`}</p>
        {pictures.length ? (
          <div className="flex gap-3 overflow-x-auto pb-1" data-testid="website-ship-pictures">
            {pictures.map((p) => <PagePicture key={p.key} base={url} path={p.path!} label={p.label} />)}
          </div>
        ) : null}
        {list.pages.length + list.entries.length ? (
          <div className="space-y-0.5">
            <p className="text-muted-foreground">Approved pages and site parts</p>
            <ul className="space-y-0.5">
              {list.pages.map((p) => <li key={p.key} className="truncate">{p.path ? <a href={`${url}${p.path}`} target="_blank" rel="noreferrer" className="hover:underline">{p.label}</a> : p.label}</li>)}
              {list.entries.map((e) => <li key={e.key} className="truncate">{e.label}</li>)}
            </ul>
          </div>
        ) : null}
        {list.code.length ? (
          <div className="space-y-0.5">
            <p className="text-muted-foreground">Website changes (code)</p>
            <ul className="max-h-48 space-y-0.5 overflow-y-auto">
              {list.code.map((c) => <li key={c.key} className="truncate"><span className="font-mono text-muted-foreground">{c.detail}</span> {c.label}</li>)}
            </ul>
          </div>
        ) : null}
        {status.problems.filter((p) => !/staging/.test(p)).map((p) => <p key={p} className="text-status-warning-foreground">{p}</p>)}
      </div>

      {status.canDeploy ? (
        <div className="space-y-1">
          <Button type="button" size="sm" disabled={!ready || deploy.isPending} onClick={() => setConfirm(true)} data-testid="website-deploy-live">Deploy to live</Button>
          {reason ? <p className="text-xs text-muted-foreground">{reason}</p> : null}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">Only John can deploy to live. Everything approved shows on staging straight away and waits there until he does.</p>
      )}
      {deploy.error ? <p role="alert" className="text-xs text-status-danger">{errorStateMessage(deploy.error)}</p> : null}

      <AlertDialog open={confirm} onOpenChange={(open) => !open && !deploy.isPending && setConfirm(false)}>
        <AlertDialogContent data-testid="website-confirm-live">
          <AlertDialogHeader>
            <AlertDialogTitle>Deploy to live: greatstoneint.com?</AlertDialogTitle>
            <AlertDialogDescription>
              Puts what staging shows on the public site: {list.total} change{list.total === 1 ? "" : "s"}. One Netlify build, about 5 minutes. The site is checked straight after, and put back by itself if a check fails.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <ul className="max-h-48 space-y-0.5 overflow-y-auto text-xs">
            {[...list.pages, ...list.entries, ...list.code].map((item) => <li key={item.key} className="truncate">{item.label}</li>)}
          </ul>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deploy.isPending}>Cancel</AlertDialogCancel>
            <Button type="button" disabled={deploy.isPending} onClick={() => deploy.mutate()}>{deploy.isPending ? "Starting" : "Deploy to live"}</Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

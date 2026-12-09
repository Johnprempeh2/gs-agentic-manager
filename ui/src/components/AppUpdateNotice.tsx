import { useEffect, useState } from "react";
import { RefreshCw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { APP_UPDATE_READY_EVENT } from "@/lib/service-worker-updates";

/**
 * A line across the top when a new release has taken over while GSAM is on
 * screen. The page keeps running the old bundle until it is hidden, which on
 * a phone's Home Screen app can be hours, so the offer stays until the user
 * reloads or dismisses it (GRE-7962). A toast was tried first and vanished
 * after 15 s, which nobody saw. Dismiss hides the offer for this version
 * only: the next takeover fires the event again and the line comes back.
 */
export function AppUpdateNotice({ reload = () => window.location.reload() }: { reload?: () => void }) {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const onUpdateReady = () => setReady(true);
    window.addEventListener(APP_UPDATE_READY_EVENT, onUpdateReady);
    return () => window.removeEventListener(APP_UPDATE_READY_EVENT, onUpdateReady);
  }, []);

  if (!ready) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="app-update-notice"
      className="flex items-center gap-3 border-b border-border bg-status-info-soft px-4 py-2 text-sm text-status-info-foreground print:hidden"
    >
      <RefreshCw className="size-4 shrink-0" aria-hidden="true" />
      <p className="min-w-0 flex-1">A new version of GSAM is ready. Reload to use it.</p>
      <Button type="button" size="sm" variant="outline" onClick={reload}>
        Reload
      </Button>
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        aria-label="Dismiss update notice"
        onClick={() => setReady(false)}
      >
        <X aria-hidden="true" />
      </Button>
    </div>
  );
}

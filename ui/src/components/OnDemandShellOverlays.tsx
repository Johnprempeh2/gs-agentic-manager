import { Suspense, useEffect, useState } from "react";
import { lazyPage } from "../lib/lazy-page";
import { useOpenedOnce } from "../hooks/useOpenedOnce";
import { OPEN_COMMAND_PALETTE_EVENT } from "../lib/global-search";
import { OPEN_ASK_EVEREST_EVENT, type OpenAskEverestDetail } from "../lib/ask-everest-events";

/**
 * Shell overlays that open on a shortcut or an event: the command palette, the
 * Ask Everest panel and the shortcuts sheet. Their code (the palette alone is
 * about 100 KB with its search parser) used to sit in the boot bundle of every
 * page. Each now loads the first time it is asked for (GRE-8208).
 *
 * Until then a small listener stands in for the overlay. When it fires, the
 * overlay's code is fetched, the overlay mounts and the same request is sent
 * again so the overlay opens exactly as if it had been listening all along.
 */

const CommandPalette = lazyPage(() => import("./CommandPalette"), "CommandPalette");
const AskEverestPanel = lazyPage(() => import("./AskEverestPanel"), "AskEverestPanel");
const KeyboardShortcutsCheatsheet = lazyPage(
  () => import("./KeyboardShortcutsCheatsheet"),
  "KeyboardShortcutsCheatsheet",
);

/** Fires `dispatch` once its siblings have mounted (and registered their listeners). */
function Replay({ dispatch }: { dispatch: () => void }) {
  useEffect(() => {
    dispatch();
    // Once only: the overlay owns the request from here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}

function isCommandPaletteShortcut(event: KeyboardEvent): boolean {
  return event.key === "k" && (event.metaKey || event.ctrlKey);
}

/** ⌘K / Ctrl+K or the open event brings the palette in, then opens it. */
export function OnDemandCommandPalette() {
  const [request, setRequest] = useState<{ query: string } | null>(null);

  useEffect(() => {
    if (request) return;
    function onKeyDown(event: KeyboardEvent) {
      if (!isCommandPaletteShortcut(event)) return;
      event.preventDefault();
      setRequest({ query: "" });
    }
    function onOpen(event: Event) {
      setRequest({ query: (event as CustomEvent<{ query?: string }>).detail?.query ?? "" });
    }
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener(OPEN_COMMAND_PALETTE_EVENT, onOpen);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener(OPEN_COMMAND_PALETTE_EVENT, onOpen);
    };
  }, [request]);

  if (!request) return null;
  return (
    <Suspense fallback={null}>
      <CommandPalette />
      <Replay
        dispatch={() =>
          window.dispatchEvent(new CustomEvent(OPEN_COMMAND_PALETTE_EVENT, { detail: { query: request.query } }))
        }
      />
    </Suspense>
  );
}

function isAskEverestShortcut(event: KeyboardEvent): boolean {
  return event.key.toLowerCase() === "j" && (event.metaKey || event.ctrlKey) && !event.altKey;
}

/** ⌘J / Ctrl+J or the open event brings the panel in, then opens it with the same request. */
export function OnDemandAskEverestPanel() {
  const [request, setRequest] = useState<OpenAskEverestDetail | null>(null);

  useEffect(() => {
    if (request) return;
    function onKeyDown(event: KeyboardEvent) {
      if (!isAskEverestShortcut(event)) return;
      event.preventDefault();
      setRequest({});
    }
    function onOpen(event: Event) {
      setRequest((event as CustomEvent<OpenAskEverestDetail>).detail ?? {});
    }
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener(OPEN_ASK_EVEREST_EVENT, onOpen);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener(OPEN_ASK_EVEREST_EVENT, onOpen);
    };
  }, [request]);

  if (!request) return null;
  return (
    <Suspense fallback={null}>
      <AskEverestPanel />
      <Replay dispatch={() => window.dispatchEvent(new CustomEvent(OPEN_ASK_EVEREST_EVENT, { detail: request }))} />
    </Suspense>
  );
}

/** The shortcuts sheet, fetched the first time it opens. */
export function OnDemandKeyboardShortcutsCheatsheet({
  open,
  onOpenChange,
  singleKeysEnabled,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  singleKeysEnabled?: boolean;
}) {
  const show = useOpenedOnce(open);
  if (!show) return null;
  return (
    <Suspense fallback={null}>
      <KeyboardShortcutsCheatsheet open={open} onOpenChange={onOpenChange} singleKeysEnabled={singleKeysEnabled} />
    </Suspense>
  );
}

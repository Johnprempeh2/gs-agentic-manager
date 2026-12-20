import { useCallback, useSyncExternalStore } from "react";

/**
 * "Read replies aloud" (GRE-8807): one switch per browser, kept in
 * localStorage so it survives a reload and is shared by every chat. Off by
 * default: a voice that starts on its own surprises people.
 */
export const READ_ALOUD_KEY = "gsam.readRepliesAloud";

type Listener = () => void;
const listeners = new Set<Listener>();

function read(): boolean {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(READ_ALOUD_KEY) === "1";
  } catch {
    return false;
  }
}

export function setReadRepliesAloud(enabled: boolean) {
  try {
    if (enabled) localStorage.setItem(READ_ALOUD_KEY, "1");
    else localStorage.removeItem(READ_ALOUD_KEY);
  } catch {
    // A browser that refuses storage still gets the switch for this page.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: Listener) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === READ_ALOUD_KEY) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** Whether new agent replies are read aloud, and a setter that every chat sees. */
export function useReadRepliesAloud(): [boolean, (enabled: boolean) => void] {
  const enabled = useSyncExternalStore(subscribe, read, () => false);
  const set = useCallback((next: boolean) => setReadRepliesAloud(next), []);
  return [enabled, set];
}

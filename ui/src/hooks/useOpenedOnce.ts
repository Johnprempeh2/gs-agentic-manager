import { useEffect, useState } from "react";

/**
 * True from the first time `open` is true, and stays true. A surface loaded on
 * demand mounts the first time it opens and keeps its code after, so closing
 * and reopening costs nothing.
 */
export function useOpenedOnce(open: boolean): boolean {
  const [opened, setOpened] = useState(open);
  useEffect(() => {
    if (open) setOpened(true);
  }, [open]);
  return opened || open;
}

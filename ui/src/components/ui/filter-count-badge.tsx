import * as React from "react"

import { cn } from "@/lib/utils"

/**
 * The small count pinned to the corner of a Filter button when filters are
 * active. One component so every page uses the `status-running` token, the
 * same liveness colour as the active Filter icon and the unread dots in the
 * inbox, issue rows and sidebar, in both themes. The parent button needs
 * `relative`.
 */
function FilterCountBadge({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="filter-count-badge"
      className={cn(
        "absolute -right-0.5 -top-0.5 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-status-running text-(length:--text-nano) font-bold text-white",
        className
      )}
      {...props}
    />
  )
}

export { FilterCountBadge }

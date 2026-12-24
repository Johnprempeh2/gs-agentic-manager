import * as React from "react"

import { cn } from "@/lib/utils"

/**
 * The small count pinned to the corner of a Filter button when filters are
 * active. One component so every page shows the same blue as the Filter icon
 * (`text-blue-600 dark:text-blue-400`) and the unread dots in the inbox,
 * issue rows and sidebar. The parent button needs `relative`.
 */
function FilterCountBadge({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="filter-count-badge"
      className={cn(
        "absolute -right-0.5 -top-0.5 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-blue-600 text-(length:--text-nano) font-bold text-white dark:bg-blue-400",
        className
      )}
      {...props}
    />
  )
}

export { FilterCountBadge }

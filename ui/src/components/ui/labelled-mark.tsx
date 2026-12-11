import * as React from "react"

/**
 * A span whose spoken text differs from what it shows: an unread badge, a
 * status dot, an icon-only chip, a count beside a heading.
 *
 * ARIA forbids `aria-label` on a generic `<span>`, so screen readers skip it
 * and read the raw content ("@", "5") instead (GRE-8285). This gives the span
 * a role that carries the label, with no change to what is on screen:
 *
 * - default, `role="img"`: a static mark. The children are presentational and
 *   the label is what gets read.
 * - `live`, `role="status"`: a count or state that changes while the page is
 *   open (unread count, "typing", a loading skeleton). Changes are announced
 *   politely without moving focus.
 *
 * Use it anywhere you would otherwise put an aria-label on a plain span. It
 * passes every other prop through, so it works as a `TooltipTrigger asChild`
 * child.
 */
function LabelledMark({
  label,
  live = false,
  ...props
}: Omit<React.ComponentProps<"span">, "aria-label" | "role"> & {
  /** What a screen reader says for this mark. */
  label: string
  /** The mark changes while the page is open; announce changes. */
  live?: boolean
}) {
  return (
    <span
      data-slot="labelled-mark"
      role={live ? "status" : "img"}
      aria-label={label}
      {...props}
    />
  )
}

export { LabelledMark }

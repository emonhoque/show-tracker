import * as React from "react"

import { cn } from "@/lib/utils"

/**
 * Determinate progress bar (`role="progressbar"`). The track is `--muted`,
 * the fill `--primary` (or a status tone); both are rounded and the fill
 * width animates unless the user prefers reduced motion. Provide a label
 * through `label` -- a bar with no text neighbour needs an accessible name.
 */
function ProgressBar({
  value,
  max = 100,
  label,
  decorative = false,
  tone = "primary",
  size = "md",
  className,
  ...props
}: Omit<React.ComponentProps<"div">, "children" | "role"> & {
  value: number
  max?: number
  /** Accessible name. Ignored when `decorative`. */
  label?: string
  /** Hide from assistive technology when adjacent text already states the value. */
  decorative?: boolean
  tone?: "primary" | "success" | "warning" | "danger"
  size?: "sm" | "md" | "lg"
}) {
  const percent = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0
  return (
    <div
      {...(decorative
        ? { "aria-hidden": true }
        : { role: "progressbar", "aria-label": label, "aria-valuemin": 0, "aria-valuemax": max, "aria-valuenow": Math.round(value) })}
      data-slot="progress"
      className={cn("w-full overflow-hidden rounded-full bg-muted", size === "sm" ? "h-1.5" : size === "lg" ? "h-2" : "h-2.5", className)}
      {...props}
    >
      <div
        data-slot="progress-fill"
        className={cn(
          "h-full rounded-full transition-[width] duration-300 motion-reduce:transition-none",
          tone === "primary" && "bg-primary",
          tone === "success" && "bg-success",
          tone === "warning" && "bg-warning",
          tone === "danger" && "bg-danger",
        )}
        style={{ width: `${percent}%` }}
      />
    </div>
  )
}

export { ProgressBar }

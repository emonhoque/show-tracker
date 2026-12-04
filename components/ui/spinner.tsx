import { Loader2 } from "lucide-react"

import { cn } from "@/lib/utils"

/**
 * The one indeterminate loading indicator (a spinning ring that holds still
 * for reduced-motion users). Use `Button loading` inside buttons, `Skeleton`
 * for content shapes, and this for a whole-view or panel wait. Pass `label`
 * to announce it; omit it when adjacent text already says "Loading".
 */
function Spinner({ size = "md", label, className }: { size?: "sm" | "md" | "lg"; label?: string; className?: string }) {
  return (
    <span
      role={label ? "status" : undefined}
      data-slot="spinner"
      className={cn("inline-flex", className)}
    >
      <Loader2
        aria-hidden="true"
        className={cn(
          "text-muted-foreground motion-safe:animate-spin",
          size === "sm" && "size-4",
          size === "md" && "size-6",
          size === "lg" && "size-8",
        )}
      />
      {label && <span className="sr-only">{label}</span>}
    </span>
  )
}

export { Spinner }

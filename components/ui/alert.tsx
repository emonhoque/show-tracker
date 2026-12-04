import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { AlertCircle, CheckCircle2, Info, TriangleAlert } from "lucide-react"

import { cn } from "@/lib/utils"

/**
 * Inline feedback banner for a message that belongs to a region of the page
 * (form errors, offline notices, setup warnings). Tinted from the semantic
 * tokens with an icon, so colour is never the only signal. Errors are
 * announced (`role="alert"`); other tones use `role="status"`.
 */
const alertVariants = cva(
  "flex items-start gap-2.5 rounded-control border p-3 text-sm [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0",
  {
    variants: {
      tone: {
        danger: "border-danger/40 bg-danger/10 text-foreground [&>svg]:text-danger",
        warning: "border-warning/40 bg-warning/10 text-foreground [&>svg]:text-warning",
        success: "border-success/40 bg-success/10 text-foreground [&>svg]:text-success",
        info: "border-border bg-muted text-foreground [&>svg]:text-primary",
      },
    },
    defaultVariants: { tone: "info" },
  }
)

const icons = { danger: AlertCircle, warning: TriangleAlert, success: CheckCircle2, info: Info } as const

function Alert({
  className,
  tone = "info",
  children,
  ...props
}: Omit<React.ComponentProps<"div">, "role"> & VariantProps<typeof alertVariants>) {
  const Icon = icons[tone ?? "info"]
  return (
    <div
      role={tone === "danger" ? "alert" : "status"}
      data-slot="alert"
      className={cn(alertVariants({ tone }), className)}
      {...props}
    >
      <Icon aria-hidden="true" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}

export { Alert }

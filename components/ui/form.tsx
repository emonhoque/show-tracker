"use client"

import * as React from "react"

import { cn } from "@/lib/utils"

/**
 * Canonical form-field parts: label, description, validation message, and a
 * `Field` wrapper that wires them to a single control with matching ids.
 * Labels are 14px/500; descriptions are 12px muted; errors are 12px danger
 * and announced politely (`role="alert"` only for errors the user must act on).
 */

function Label({ className, ...props }: React.ComponentProps<"label">) {
  return (
    <label
      data-slot="label"
      className={cn("text-sm font-medium text-foreground leading-snug", className)}
      {...props}
    />
  )
}

function FieldDescription({ className, ...props }: React.ComponentProps<"p">) {
  return <p data-slot="field-description" className={cn("text-xs text-muted-foreground", className)} {...props} />
}

function FieldError({ className, ...props }: React.ComponentProps<"p">) {
  return <p data-slot="field-error" role="alert" className={cn("text-xs font-medium text-danger", className)} {...props} />
}

interface FieldProps {
  label: React.ReactNode
  /** Appends a required marker and sets `aria-required` on the control. */
  required?: boolean
  description?: React.ReactNode
  /** Validation message. When set, the control gets `aria-invalid`. */
  error?: React.ReactNode
  /** Hide the label visually but keep it for assistive technology. */
  hideLabel?: boolean
  className?: string
  /** Exactly one form control element (Input, Textarea, NativeSelect, ...). */
  children: React.ReactElement<Record<string, unknown>>
}

function Field({ label, required, description, error, hideLabel, className, children }: FieldProps) {
  const id = React.useId()
  const controlId = (children.props.id as string | undefined) ?? `${id}-control`
  const descriptionId = description ? `${id}-description` : undefined
  const errorId = error ? `${id}-error` : undefined
  const describedBy = [children.props["aria-describedby"] as string | undefined, descriptionId, errorId]
    .filter(Boolean)
    .join(" ") || undefined

  return (
    <div data-slot="field" className={cn("grid grid-cols-1 gap-1.5", className)}>
      <Label htmlFor={controlId} className={hideLabel ? "sr-only" : undefined}>
        {label}
        {required && <span aria-hidden="true" className="ms-0.5 text-danger">*</span>}
      </Label>
      {React.cloneElement(children, {
        id: controlId,
        "aria-describedby": describedBy,
        "aria-invalid": error ? true : children.props["aria-invalid"],
        "aria-required": required ? true : children.props["aria-required"],
      })}
      {description && <FieldDescription id={descriptionId}>{description}</FieldDescription>}
      {error && <FieldError id={errorId}>{error}</FieldError>}
    </div>
  )
}

/**
 * Checkbox with its label (and optional description) as one 44px-tall target.
 * Uses the native input, so keyboard, form and screen-reader behaviour are
 * the platform's; `accent-color` takes the theme's primary.
 */
function CheckboxField({
  label,
  description,
  className,
  ...props
}: Omit<React.ComponentProps<"input">, "type"> & { label: React.ReactNode; description?: React.ReactNode }) {
  return (
    <label
      data-slot="checkbox-field"
      data-focus-proxy=""
      className={cn(
        "flex min-h-[var(--control-height)] cursor-pointer items-center gap-3 rounded-control py-1.5 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50",
        className,
      )}
    >
      <input
        type="checkbox"
        data-slot="checkbox"
        className="size-5 shrink-0 cursor-[inherit] accent-primary outline-none"
        {...props}
      />
      <span className="grid min-w-0 gap-0.5">
        <span className="text-sm font-medium text-foreground">{label}</span>
        {description && <span className="text-xs text-muted-foreground">{description}</span>}
      </span>
    </label>
  )
}

/**
 * On/off setting that applies immediately (use a checkbox for values that are
 * submitted with a form). A real `role="switch"` button, so Space/Enter toggle
 * it and the checked state is exposed as `aria-checked`. It is drawn 24px high and can be pressed over 44px. On, its edge is the accent for
 * borders (--primary), which stands apart from the page in every theme where the fill alone does not (2.2:1 in Crimson dark).
 */
function Switch({
  checked,
  onCheckedChange,
  className,
  ...props
}: Omit<React.ComponentProps<"button">, "onChange" | "role"> & {
  checked: boolean
  onCheckedChange: (checked: boolean) => void
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      data-slot="switch"
      data-state={checked ? "checked" : "unchecked"}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        "relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border border-input bg-muted transition-colors disabled:cursor-not-allowed disabled:border-border disabled:opacity-50 after:absolute after:inset-x-0 after:-inset-y-[11px] after:content-[''] data-[state=checked]:border-primary data-[state=checked]:bg-primary-fill",
        className,
      )}
      {...props}
    >
      <span
        aria-hidden="true"
        className="pointer-events-none block size-4 translate-x-0.5 rounded-full bg-muted-foreground transition-transform motion-reduce:transition-none data-[state=checked]:translate-x-6 data-[state=checked]:bg-primary-foreground"
        data-state={checked ? "checked" : "unchecked"}
      />
    </button>
  )
}

export { CheckboxField, Field, FieldDescription, FieldError, Label, Switch }

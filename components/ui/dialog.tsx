"use client"

import * as React from "react"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import { XIcon } from "lucide-react"

import { cn } from "@/lib/utils"
import { lastMenuTrigger } from "@/lib/menu-trigger"
import { revealTabbed } from "@/lib/reveal-tabbed"

function Dialog({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />
}

function DialogTrigger({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogPortal({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />
}

function DialogClose({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

function DialogOverlay({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      className={cn(
        "data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-black/50",
        className
      )}
      {...props}
    />
  )
}

/**
 * A dialog opened over another is narrower than it and lifted above it, and dims that dialog instead of darkening the
 * page a second time (styles in globals.css). Found from the document, so it applies wherever the child is declared.
 * Returns the undo for when the upper dialog goes.
 */
function stackOverOpenDialog(content: HTMLElement, overlay: HTMLElement | null) {
  const below = [...content.ownerDocument.querySelectorAll<HTMLElement>('[data-slot="dialog-content"][data-state="open"]')]
    .filter((other) => other.compareDocumentPosition(content) & 4 /* content follows it */)
    .at(-1)
  if (!below) return
  content.setAttribute("data-nested", "")
  overlay?.setAttribute("data-nested", "")
  below.setAttribute("data-covered", "")
  // About 86% of the dialog below, but not under a comfortable form width where there is room for one. The upper
  // dialog's own max width still applies.
  const fit = () => {
    const width = below.offsetWidth
    if (width) content.style.width = `max(${Math.round(width * 0.86)}px, min(20rem, ${width}px))`
  }
  fit()
  const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fit)
  observer?.observe(below)
  return () => {
    observer?.disconnect()
    below.removeAttribute("data-covered")
  }
}

function DialogContent({
  className,
  children,
  showCloseButton = true,
  onOpenAutoFocus,
  onCloseAutoFocus,
  onKeyUp,
  ...props
}: Omit<React.ComponentProps<typeof DialogPrimitive.Content>, "ref"> & {
  showCloseButton?: boolean
}) {
  // Radix returns focus only to a DialogTrigger. A dialog opened by an ordinary
  // button (controlled state) would otherwise drop focus to <body> on close.
  const opener = React.useRef<HTMLElement | null>(null)
  const overlay = React.useRef<HTMLDivElement>(null)
  const unstack = React.useRef<(() => void) | undefined>(undefined)
  const stack = React.useCallback((node: HTMLDivElement | null) => {
    unstack.current?.()
    unstack.current = node ? stackOverOpenDialog(node, overlay.current) : undefined
  }, [])
  return (
    <DialogPortal data-slot="dialog-portal">
      <DialogOverlay ref={overlay} />
      <DialogPrimitive.Content
        ref={stack}
        data-slot="dialog-content"
        className={cn(
          "bg-popover text-popover-foreground data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 fixed top-[50%] left-[50%] z-50 grid w-full max-w-[calc(100%-2rem)] translate-x-[-50%] translate-y-[-50%] gap-4 rounded-card border p-6 shadow-lg duration-200 sm:max-w-lg",
          className
        )}
        onOpenAutoFocus={(event) => {
          // A menu item is gone by the time the dialog closes: go back to the control that opened its menu.
          const active = document.activeElement instanceof HTMLElement ? document.activeElement : null
          opener.current = active?.closest('[role="menu"]') ? lastMenuTrigger() : active
          onOpenAutoFocus?.(event)
        }}
        onCloseAutoFocus={(event) => {
          onCloseAutoFocus?.(event)
          const target = opener.current
          opener.current = null
          if (event.defaultPrevented || !target?.isConnected || target === document.body) return
          event.preventDefault()
          target.focus()
        }}
        onKeyUp={(event) => {
          onKeyUp?.(event)
          revealTabbed(event)
        }}
        {...props}
      >
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close
            data-slot="dialog-close"
            className="absolute end-3 top-3 inline-flex size-[var(--control-height)] items-center justify-center rounded-control text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"
          >
            <XIcon />
            <span className="sr-only">Close</span>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPortal>
  )
}

/** The scrolling part of a dialog. Its side padding, cancelled by the margin, holds the rings of full-width controls. */
function DialogBody({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-body"
      className={cn("-mx-1 min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-1 py-4", className)}
      {...props}
    />
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-2 pe-10 text-center sm:text-left", className)}
      {...props}
    />
  )
}

function DialogFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "flex flex-col-reverse gap-2 sm:flex-row sm:justify-end",
        className
      )}
      {...props}
    />
  )
}

function DialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn("text-lg leading-snug font-semibold", className)}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn("text-muted-foreground text-sm", className)}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
}

"use client"

import * as React from "react"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import { XIcon } from "lucide-react"

import { Alert } from "@/components/ui/alert"
import { closesWithBack } from "@/lib/back-closes"
import { cn } from "@/lib/utils"
import { lastMenuTrigger } from "@/lib/menu-trigger"
import { revealTabbed } from "@/lib/reveal-tabbed"
import "./dialog.css"

export type DialogSize = "confirm" | "form" | "complex" | "picker"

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

/**
 * Tracks the visible viewport on sized dialogs so full-screen sheets and cards
 * remain usable when a phone keyboard opens or the screen is short (< 480px).
 * Pinch-zoom (scale !== 1) is ignored.
 */
function observeVisibleViewport(content: HTMLElement) {
  const win = content.ownerDocument.defaultView
  if (!win) return
  const vv = win.visualViewport
  const update = () => {
    if (vv) {
      if (vv.scale !== 1) return
      content.style.setProperty("--dialog-vh", `${Math.round(vv.height)}px`)
      content.style.setProperty("--dialog-vtop", `${Math.round(vv.offsetTop)}px`)
      if (vv.height < 480) content.setAttribute("data-short", "")
      else content.removeAttribute("data-short")
    } else {
      content.style.removeProperty("--dialog-vh")
      content.style.removeProperty("--dialog-vtop")
      if (win.innerHeight < 480) content.setAttribute("data-short", "")
      else content.removeAttribute("data-short")
    }
  }
  const onResize = () => {
    update()
    if (vv && vv.scale !== 1) return
    const active = content.ownerDocument.activeElement
    if (
      active instanceof win.HTMLElement &&
      content.contains(active) &&
      active.closest('[data-slot="dialog-body"]') &&
      typeof active.scrollIntoView === "function"
    ) {
      win.requestAnimationFrame(() => {
        active.scrollIntoView({ block: "nearest", inline: "nearest" })
      })
    }
  }
  update()
  vv?.addEventListener("resize", onResize)
  vv?.addEventListener("scroll", update)
  win.addEventListener("resize", onResize)
  return () => {
    vv?.removeEventListener("resize", onResize)
    vv?.removeEventListener("scroll", update)
    win.removeEventListener("resize", onResize)
    content.removeAttribute("data-short")
    content.style.removeProperty("--dialog-vh")
    content.style.removeProperty("--dialog-vtop")
  }
}

function DialogContent({
  className,
  children,
  showCloseButton = true,
  size,
  busy = false,
  onOpenAutoFocus,
  onCloseAutoFocus,
  onEscapeKeyDown,
  onInteractOutside,
  onKeyUp,
  ...props
}: Omit<React.ComponentProps<typeof DialogPrimitive.Content>, "ref"> & {
  showCloseButton?: boolean
  size?: DialogSize
  /** Prevents dismissal via close button, Escape or outside click while saving. */
  busy?: boolean
}) {
  // Radix returns focus only to a DialogTrigger. A dialog opened by an ordinary
  // button (controlled state) would otherwise drop focus to <body> on close.
  const opener = React.useRef<HTMLElement | null>(null)
  const overlay = React.useRef<HTMLDivElement>(null)
  const unstack = React.useRef<(() => void) | undefined>(undefined)
  const unviewport = React.useRef<(() => void) | undefined>(undefined)
  const unback = React.useRef<(() => void) | undefined>(undefined)
  const stack = React.useCallback((node: HTMLDivElement | null) => {
    unstack.current?.()
    unviewport.current?.()
    unback.current?.()
    unstack.current = node ? stackOverOpenDialog(node, overlay.current) : undefined
    unviewport.current = node && size ? observeVisibleViewport(node) : undefined
    unback.current = closesWithBack(node)
  }, [size])
  return (
    <DialogPortal data-slot="dialog-portal">
      <DialogOverlay ref={overlay} />
      <DialogPrimitive.Content
        ref={stack}
        data-slot="dialog-content"
        data-size={size}
        className={cn(
          "bg-popover text-popover-foreground data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 fixed top-[50%] left-[50%] z-50 grid w-full max-w-[calc(100%-2rem)] translate-x-[-50%] translate-y-[-50%] gap-4 rounded-card border p-6 shadow-lg duration-200 sm:max-w-lg",
          className
        )}
        onOpenAutoFocus={(event) => {
          // A menu item is gone by the time the dialog closes: go back to the control that opened its menu.
          const active = document.activeElement instanceof HTMLElement ? document.activeElement : null
          opener.current = active?.closest('[role="menu"]') ? lastMenuTrigger() : active
          onOpenAutoFocus?.(event)
          if (event.defaultPrevented || !(event.target instanceof HTMLElement)) return
          // A dialog that starts with a choice opens on the chosen option, not on the first one.
          const first = event.target.querySelector<HTMLElement>('input:not([type="hidden"]):not(:disabled), select, textarea, button:not(:disabled), a[href]')
          if (!(first instanceof HTMLInputElement) || first.type !== "radio" || first.checked) return
          const chosen = first.closest('[role="radiogroup"]')?.querySelector<HTMLElement>("input:checked")
          if (!chosen) return
          event.preventDefault()
          chosen.focus()
        }}
        onCloseAutoFocus={(event) => {
          onCloseAutoFocus?.(event)
          const target = opener.current
          opener.current = null
          if (event.defaultPrevented || !target?.isConnected || target === document.body) return
          event.preventDefault()
          target.focus()
        }}
        onEscapeKeyDown={(event) => {
          if (busy) {
            event.preventDefault()
            return
          }
          // Escape empties a typed search first (components/ui/search-field.tsx) and closes the dialog the next time.
          const field = event.target instanceof HTMLElement ? event.target.closest<HTMLInputElement>('[data-slot="search-field"] input') : null
          if (field?.value) {
            event.preventDefault()
            return
          }
          onEscapeKeyDown?.(event)
        }}
        onInteractOutside={(event) => {
          if (busy) {
            event.preventDefault()
            return
          }
          onInteractOutside?.(event)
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
            disabled={busy}
            className="absolute end-3 top-3 inline-flex size-[var(--control-height)] items-center justify-center rounded-control text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"
          >
            <XIcon />
            <span className="sr-only">Close</span>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPortal>
  )
}

/**
 * `onOpenAutoFocus` for a dialog that is read first: it opens on its title (`tabIndex={-1}`) instead of on its first control, which may
 * stand at the very end of it or be the one that removes something.
 */
function focusDialogTitle(event: Event) {
  const title = (event.currentTarget as HTMLElement | null)?.querySelector<HTMLElement>('[data-slot="dialog-title"]')
  if (!title) return
  event.preventDefault()
  title.focus({ preventScroll: true })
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

function DialogHeader({
  className,
  children,
  tools,
  ...props
}: React.ComponentProps<"div"> & { tools?: React.ReactNode }) {
  return (
    <div
      data-slot="dialog-header"
      data-has-tools={tools ? "" : undefined}
      className={cn("flex flex-col gap-2 pe-10 text-center sm:text-left", className)}
      {...props}
    >
      {tools ? (
        <>
          <div data-slot="dialog-header-top">{children}</div>
          <div data-slot="dialog-header-tools">{tools}</div>
        </>
      ) : (
        children
      )}
    </div>
  )
}

/**
 * The buttons of a dialog. A dialog that can fail passes `error` (empty until it does): its message stands above the buttons, which keep
 * their own row from the start, so the one that was pressed is not drawn anew and keeps the keyboard when the message appears.
 */
function DialogFooter(allProps: React.ComponentProps<"div"> & { error?: React.ReactNode }) {
  const { className, error, children, ...props } = allProps
  const canFail = "error" in allProps
  return (
    <div
      data-slot="dialog-footer"
      data-can-fail={canFail ? "" : undefined}
      className={cn(
        "flex flex-col-reverse gap-2 sm:flex-row sm:justify-end",
        className
      )}
      {...props}
    >
      {canFail ? (
        <>
          {Boolean(error) && (
            <div data-slot="dialog-footer-error">
              {typeof error === "string" ? <Alert tone="danger">{error}</Alert> : error}
            </div>
          )}
          <div data-slot="dialog-footer-actions">{children}</div>
        </>
      ) : (
        children
      )}
    </div>
  )
}

function DialogSection({
  title,
  className,
  children,
  ...props
}: React.ComponentProps<"section"> & { title?: string }) {
  return (
    <section className={cn("dialog-section", className)} {...props}>
      {title && <h3 className="dialog-section-title">{title}</h3>}
      {children}
    </section>
  )
}

function DialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn("text-lg leading-snug font-semibold wrap-anywhere", className)}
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
      className={cn("text-muted-foreground text-sm wrap-anywhere", className)}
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
  DialogSection,
  DialogTitle,
  DialogTrigger,
  focusDialogTitle,
}

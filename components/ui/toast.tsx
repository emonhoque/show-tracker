'use client'

import React, { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button, IconButton } from '@/components/ui/button'
import { useIsClient } from '@/lib/hooks/browser-state'

interface Toast {
  id: string
  title: string
  description?: string
  type?: 'success' | 'error' | 'info'
  duration?: number
  /** One thing to do about it, for example Undo. Pressing it closes the toast; the page has another way to the same thing. */
  action?: { label: string; onPress: () => void }
  /** What it is about: a newer toast about the same takes the place of the older one, whose action may no longer make sense. */
  about?: string
}

interface ToastContextType {
  showToast: (toast: Omit<Toast, 'id'>) => void
}

const ToastContext = createContext<ToastContextType | undefined>(undefined)

const toastTone = {
  success: { icon: CheckCircle2, accent: 'border-s-success', iconClass: 'text-success' },
  error: { icon: AlertCircle, accent: 'border-s-danger', iconClass: 'text-danger' },
  info: { icon: Info, accent: 'border-s-primary', iconClass: 'text-primary' },
} as const

/**
 * Toast: a `--popover` card with a 4px semantic accent edge, an icon, a title
 * and optional description, and a 36px dismiss control. Colour is never the
 * only signal (icon + text). It is read out by the Announcer below, not by itself.
 * It leaves by itself, an error after eight seconds at the earliest, and never while the pointer or the focus is on it.
 * Closed from the keyboard, it gives the focus back to the control that had it, or to the page.
 */
function ToastItem({ toast, onRemove }: { toast: Toast; onRemove: () => void }) {
  const tone = toastTone[toast.type ?? 'info']
  const Icon = tone.icon
  const [held, setHeld] = useState(false)
  const card = useRef<HTMLDivElement>(null)
  const before = useRef<HTMLElement | null>(null)
  const remove = useRef(onRemove)
  useEffect(() => { remove.current = onRemove })
  useEffect(() => {
    if (held) return
    const timer = setTimeout(() => remove.current(), Math.max(toast.duration || 3000, toast.type === 'error' ? 8000 : 0))
    return () => clearTimeout(timer)
  }, [held, toast.duration, toast.type])

  /** `detail` is 0 for a press of the keyboard. What the action itself focused is left alone. */
  const leave = (event: React.MouseEvent) => {
    const lost = event.detail === 0 && card.current?.contains(document.activeElement)
    onRemove()
    if (!lost) return
    const target = before.current?.isConnected ? before.current : document.getElementById('main-content')
    target?.focus({ preventScroll: true })
  }

  return (
    <div
      ref={card}
      data-slot="toast"
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocus={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) before.current = event.relatedTarget as HTMLElement | null
        setHeld(true)
      }}
      onBlur={() => setHeld(false)}
      className={cn(
        'flex w-full max-w-sm items-start gap-3 rounded-control border border-s-4 bg-popover p-3 ps-3.5 text-popover-foreground shadow-lg animate-in fade-in-0 slide-in-from-right-4 motion-reduce:animate-none',
        tone.accent,
      )}
    >
      <Icon aria-hidden="true" className={cn('mt-0.5 size-4 shrink-0', tone.iconClass)} />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold leading-snug">{toast.title}</p>
        {toast.description && <p className="mt-0.5 text-sm text-muted-foreground">{toast.description}</p>}
      </div>
      {toast.action && (
        <Button type="button" variant="outline" size="sm" className="-my-1 shrink-0" onClick={(event) => { toast.action?.onPress(); leave(event) }}>{toast.action.label}</Button>
      )}
      <IconButton label="Dismiss notification" size="icon-sm" onClick={leave} className="-my-1 -me-1">
        <X />
      </IconButton>
    </div>
  )
}

/** How long a message stays in the Announcer: long enough to be noticed there, short enough not to be found twice by somebody reading on. */
const SPOKEN_MS = 2000

function Spoken({ toast: { id, title, description }, onSpoken }: { toast: Toast; onSpoken: (id: string) => void }) {
  useEffect(() => {
    const timer = setTimeout(() => onSpoken(id), SPOKEN_MS)
    return () => clearTimeout(timer)
  }, [id, onSpoken])
  return <p>{title}{description ? `. ${description}` : ''}</p>
}

/**
 * Reads every toast out: politely, an error at once. A screen reader only notices text that is put into a region it already knows, so both
 * are on the page from the start. An open dialog hides everything beside it from assistive technology (Radix `hideOthers`), which silenced
 * the messages of its own buttons ("Copied", "Could not save"); this element takes that back for itself. It has nothing to press.
 */
function Announcer({ toasts, onSpoken }: { toasts: readonly Toast[]; onSpoken: (id: string) => void }) {
  const stay = useCallback((node: HTMLDivElement | null) => {
    if (!node) return
    const show = () => { if (node.hasAttribute('aria-hidden')) node.removeAttribute('aria-hidden') }
    show()
    const observer = new MutationObserver(show)
    observer.observe(node, { attributes: true, attributeFilter: ['aria-hidden'] })
    return () => observer.disconnect()
  }, [])
  const region = (error: boolean) => (
    <div role={error ? 'alert' : 'status'} aria-live={error ? 'assertive' : 'polite'} aria-atomic="false">
      {toasts.filter((toast) => (toast.type === 'error') === error).map((toast) => <Spoken key={toast.id} toast={toast} onSpoken={onSpoken} />)}
    </div>
  )
  return createPortal(<div ref={stay} data-slot="toast-announcer" className="sr-only">{region(false)}{region(true)}</div>, document.body)
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const [spoken, setSpoken] = useState<Toast[]>([])
  // Portal target (document.body) exists only on the client.
  const mounted = useIsClient()

  const showToast = useCallback((toast: Omit<Toast, 'id'>) => {
    const id = Math.random().toString(36).slice(2, 11)
    setToasts(prev => [...prev.filter(({ about }) => !about || about !== toast.about), { ...toast, id }])
    setSpoken(prev => [...prev, { ...toast, id }])
  }, [])

  const forget = useCallback((id: string) => setSpoken(prev => prev.filter(t => t.id !== id)), [])

  const removeToast = useCallback((id: string) => {
    setToasts(prev => prev.filter(t => t.id !== id))
  }, [])

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      {mounted && <Announcer toasts={spoken} onSpoken={forget} />}
      {mounted && (
        <div data-slot="toasts" className="fixed inset-x-4 top-[calc(1rem+var(--app-nav-top,0px))] z-[60] flex flex-col items-end gap-2 sm:inset-x-auto sm:right-4">
          {toasts.map((toast) => (
            <ToastItem
              key={toast.id}
              toast={toast}
              onRemove={() => removeToast(toast.id)}
            />
          ))}
        </div>
      )}
    </ToastContext.Provider>
  )
}

export function useToast() {
  const context = useContext(ToastContext)
  if (context === undefined) {
    throw new Error('useToast must be used within a ToastProvider')
  }
  return context
}

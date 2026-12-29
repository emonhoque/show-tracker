'use client'

import React, { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react'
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
 * only signal (icon + text). Errors use `role="alert"`; the rest `status`.
 * It leaves by itself, an error after eight seconds at the earliest, and never while the pointer or the focus is on it.
 */
function ToastItem({ toast, onRemove }: { toast: Toast; onRemove: () => void }) {
  const tone = toastTone[toast.type ?? 'info']
  const Icon = tone.icon
  const [held, setHeld] = useState(false)
  const remove = useRef(onRemove)
  useEffect(() => { remove.current = onRemove })
  useEffect(() => {
    if (held) return
    const timer = setTimeout(() => remove.current(), Math.max(toast.duration || 3000, toast.type === 'error' ? 8000 : 0))
    return () => clearTimeout(timer)
  }, [held, toast.duration, toast.type])

  return (
    <div
      role={toast.type === 'error' ? 'alert' : 'status'}
      data-slot="toast"
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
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
        <Button type="button" variant="outline" size="sm" className="-my-1 shrink-0" onClick={() => { toast.action?.onPress(); onRemove() }}>{toast.action.label}</Button>
      )}
      <IconButton label="Dismiss notification" size="icon-sm" onClick={onRemove} className="-my-1 -me-1">
        <X />
      </IconButton>
    </div>
  )
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  // Portal target (document.body) exists only on the client.
  const mounted = useIsClient()

  const showToast = useCallback((toast: Omit<Toast, 'id'>) => {
    const id = Math.random().toString(36).slice(2, 11)
    setToasts(prev => [...prev.filter(({ about }) => !about || about !== toast.about), { ...toast, id }])
  }, [])

  const removeToast = useCallback((id: string) => {
    setToasts(prev => prev.filter(t => t.id !== id))
  }, [])

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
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

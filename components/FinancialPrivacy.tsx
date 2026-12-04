'use client'

import { cloneElement, createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { ActionButton, Button } from '@/components/ui/button'
import { Field } from '@/components/ui/form'
import { cn } from '@/lib/utils'
import './financial-privacy.css'

/**
 * Reusable, presentation-level financial privacy for amounts shown on screen
 * (Spending, Merchandise prices and collection totals). Concealed by default;
 * a page wraps its content in <FinancialPrivacyProvider>, so state is created
 * fresh on every page visit or reload and is never persisted.
 *
 * This hides values from view, screen capture over a shoulder, and the DOM.
 * It is NOT an authorization boundary: the API responses are unchanged and
 * access control still lives in the server and RLS.
 *
 * Concealed values are never rendered, only a placeholder with a generic
 * accessible name, so no tooltip, aria-label or hidden text carries them.
 */

interface FinancialPrivacyState {
  revealed: boolean
  reveal: () => void
  toggle: () => void
}

// Fail closed: with no provider, amounts stay concealed.
const FinancialPrivacyContext = createContext<FinancialPrivacyState>({
  revealed: false,
  reveal: () => {},
  toggle: () => {},
})

export function FinancialPrivacyProvider({ children }: { children: ReactNode }) {
  const [revealed, setRevealed] = useState(false)
  const reveal = useCallback(() => setRevealed(true), [])
  const toggle = useCallback(() => setRevealed((r) => !r), [])
  const value = useMemo(() => ({ revealed, reveal, toggle }), [revealed, reveal, toggle])
  return <FinancialPrivacyContext.Provider value={value}>{children}</FinancialPrivacyContext.Provider>
}

export function useFinancialPrivacy() {
  return useContext(FinancialPrivacyContext)
}

type MaskSize = 'sm' | 'md' | 'lg' | 'hero' | 'text'

interface PrivateValueProps {
  /** The value to show once revealed. Not rendered while concealed. */
  children: ReactNode
  /** Placeholder width. Fixed per size so its length never reflects the value. */
  size?: MaskSize
  className?: string
}

/**
 * An amount (or a financial detail such as a show's name in "Priciest")
 * that renders as a translucent censor bar until the page is revealed. The
 * placeholder and the revealed text share a minimum width so toggling does
 * not shift neighbouring layout.
 */
export function PrivateValue({ children, size = 'md', className = '' }: PrivateValueProps) {
  const { revealed } = useFinancialPrivacy()
  if (!revealed) {
    return (
      <span
        role="img"
        aria-label="Hidden amount"
        className={`fin-mask fin-mask-${size} ${className}`}
      />
    )
  }
  return <span className={`fin-value fin-value-${size} ${className}`}>{children}</span>
}

/** A chart bar whose length would otherwise encode the amount. */
export function PrivateBarFill({
  percent,
  className = '',
}: {
  percent: number
  className?: string
}) {
  const { revealed } = useFinancialPrivacy()
  return (
    <div
      aria-hidden="true"
      className={`${className} ${revealed ? '' : 'fin-bar-concealed'}`}
      style={{ width: revealed ? `${percent}%` : '100%' }}
    />
  )
}

/**
 * The one Reveal / Hide control (eye / eye-off + label), a standard
 * secondary ActionButton. `subject` names what is being hidden for assistive
 * technology; the visible label stays "Reveal" / "Hide". The name states the
 * action the button will take, so it deliberately has no `aria-pressed`: a
 * toggle must change either its name or its pressed state, never both.
 */
export function PrivacyToggle({
  subject = 'amounts',
  className,
}: {
  subject?: string
  className?: string
}) {
  const { revealed, toggle } = useFinancialPrivacy()
  const Icon = revealed ? EyeOff : Eye
  return (
    <ActionButton
      type="button"
      onClick={toggle}
      aria-label={`${revealed ? 'Hide' : 'Reveal'} ${subject}`}
      className={className}
    >
      <Icon aria-hidden="true" />
      <span>{revealed ? 'Hide' : 'Reveal'}</span>
    </ActionButton>
  )
}

/**
 * Stand-in for an amount input while concealed, so an existing value is not
 * exposed just because its row is being edited. Editing it requires an
 * explicit reveal.
 */
function ConcealedField({ label, onReveal }: { label: string; onReveal: () => void }) {
  return (
    <div className="fin-field">
      <span role="img" aria-label={label} className="fin-mask fin-mask-md" />
      <Button type="button" variant="ghost" size="sm" onClick={onReveal} className="text-primary">
        Reveal to edit
      </Button>
    </div>
  )
}

/**
 * A labelled amount field that is valid in both states. Revealed, it is the
 * shared `Field` (label for the real control). Concealed there is no control to
 * label, so the label becomes plain text naming a group that holds the mask and
 * the "Reveal to edit" action; nothing points at an element that is not there.
 * `children` is the real input (a single element, as `Field` requires).
 */
export function ConcealableField({
  label,
  concealedLabel = 'Amount hidden',
  hideLabel,
  className,
  children,
}: {
  label: string
  concealedLabel?: string
  hideLabel?: boolean
  className?: string
  children: ReactElement<Record<string, unknown>>
}) {
  const { revealed, reveal } = useFinancialPrivacy()
  const labelId = useId()
  const inputId = typeof children.props.id === 'string' ? children.props.id : `${labelId}-input`
  const focusAfterReveal = useRef(false)

  useEffect(() => {
    if (revealed && focusAfterReveal.current) {
      focusAfterReveal.current = false
      document.getElementById(inputId)?.focus()
    }
  }, [inputId, revealed])

  if (revealed) {
    return <Field label={label} hideLabel={hideLabel} className={className}>{cloneElement(children, { id: inputId })}</Field>
  }
  return (
    <div role="group" aria-labelledby={labelId} className={cn('grid gap-1.5', className)}>
      <span id={labelId} className={hideLabel ? 'sr-only' : 'text-sm font-medium leading-snug text-foreground'}>{label}</span>
      <ConcealedField label={concealedLabel} onReveal={() => {
        focusAfterReveal.current = true
        reveal()
      }} />
    </div>
  )
}

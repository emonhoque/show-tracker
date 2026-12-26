'use client'

import { cloneElement, createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { ActionButton, Button, IconButton } from '@/components/ui/button'
import { Field } from '@/components/ui/form'
import { useFirstAnswer } from '@/lib/page-answers'
import { cn } from '@/lib/utils'
import './financial-privacy.css'

/**
 * Reusable, presentation-level financial privacy for amounts shown on screen
 * (Spending, Merchandise prices and collection totals). Concealed by default;
 * a page wraps its content in <FinancialPrivacyProvider>, so state is created
 * fresh on every page visit or reload.
 *
 * With `followPreference`, the provider reads the member's saved expense
 * visibility (MAINT-07.3, /api/profile/expense-visibility). "Always shown"
 * reveals the amounts and removes the Reveal / Hide action altogether; "Hidden
 * by default" keeps the action (FC-048, QA-017). It always starts concealed and
 * stays concealed if the read fails, so no amount flashes into view during
 * loading or after switching accounts; the action appears once the preference
 * is known (or could not be read). Reveal and Hide are temporary: they never
 * change the saved preference. Only Settings saves it.
 *
 * `NothingToConceal` marks a region with no recorded amounts (for example a
 * year without expenses): its zero figures are shown and no Reveal / Hide
 * action is offered there, because there is nothing to reveal.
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
  /** Whether a Reveal / Hide action belongs here: false while the saved preference is loading, when it is "always
   * shown", and inside `NothingToConceal`. */
  canToggle: boolean
  reveal: () => void
  toggle: () => void
}

// Fail closed: with no provider, amounts stay concealed.
const FinancialPrivacyContext = createContext<FinancialPrivacyState>({
  revealed: false,
  canToggle: true,
  reveal: () => {},
  toggle: () => {},
})

export const EXPENSE_VISIBILITY_URL = '/api/profile/expense-visibility'

/** The member's saved default, or null when it is unknown (not loaded or unavailable), which means concealed. */
export async function fetchExpenseVisibilityPreference(signal?: AbortSignal): Promise<boolean | null> {
  try {
    const response = await fetch(EXPENSE_VISIBILITY_URL, { cache: 'no-store', signal })
    if (!response.ok) return null
    const data = await response.json().catch(() => null)
    return typeof data?.show_expenses_by_default === 'boolean' ? data.show_expenses_by_default : null
  } catch {
    return null
  }
}

export function FinancialPrivacyProvider({ children, followPreference = false }: {
  children: ReactNode
  /** Start revealed when the member's saved preference says so (their own amounts only). */
  followPreference?: boolean
}) {
  // The preference as the page itself brought it, just read for this member. One kept from an earlier visit is not used: it could have
  // been changed on another device since, and an amount must never flash into view.
  const first = useFirstAnswer<{ show_expenses_by_default?: unknown }>(followPreference ? EXPENSE_VISIBILITY_URL : null)
  const given = first?.current === true
  const always = given && first.data.show_expenses_by_default === true
  const [revealed, setRevealed] = useState(always)
  // 'pending' until the saved preference is read; 'hidden' also covers a failed read (fail closed, action offered).
  const [preference, setPreference] = useState<'pending' | 'hidden' | 'always'>(always ? 'always' : followPreference && !given ? 'pending' : 'hidden')
  // Set by the member's own Reveal or Hide; a preference read that finishes afterwards must not override it.
  const chosen = useRef(false)
  const reveal = useCallback(() => { chosen.current = true; setRevealed(true) }, [])
  const toggle = useCallback(() => { chosen.current = true; setRevealed((r) => !r) }, [])

  useEffect(() => {
    if (!followPreference || given) return
    const controller = new AbortController()
    void fetchExpenseVisibilityPreference(controller.signal).then((show) => {
      if (controller.signal.aborted) return
      if (show === true && !chosen.current) {
        setRevealed(true)
        setPreference('always')
      } else {
        setPreference('hidden')
      }
    })
    return () => controller.abort()
  }, [followPreference, given])

  const value = useMemo(
    () => ({ revealed, canToggle: preference === 'hidden', reveal, toggle }),
    [revealed, preference, reveal, toggle],
  )
  return <FinancialPrivacyContext.Provider value={value}>{children}</FinancialPrivacyContext.Provider>
}

export function useFinancialPrivacy() {
  return useContext(FinancialPrivacyContext)
}

/** A region with no recorded amounts: zero figures are shown and no Reveal / Hide action is offered inside it. */
export function NothingToConceal({ children }: { children: ReactNode }) {
  const parent = useFinancialPrivacy()
  const value = useMemo(() => ({ ...parent, revealed: true, canToggle: false }), [parent])
  return <FinancialPrivacyContext.Provider value={value}>{children}</FinancialPrivacyContext.Provider>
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
 * secondary ActionButton. It renders nothing when no action belongs here
 * (`canToggle`: preference loading or "always shown", or nothing to conceal). `subject` names what is being hidden for assistive
 * technology; the visible label stays "Reveal" / "Hide". The name states the
 * action the button will take, so it deliberately has no `aria-pressed`: a
 * toggle must change either its name or its pressed state, never both.
 * `iconOnly` is for a place directly beside the amount, where the eye alone says what it does.
 */
export function PrivacyToggle({
  subject = 'amounts',
  iconOnly = false,
  className,
}: {
  subject?: string
  iconOnly?: boolean
  className?: string
}) {
  const { revealed, canToggle, toggle } = useFinancialPrivacy()
  if (!canToggle) return null
  const Icon = revealed ? EyeOff : Eye
  if (iconOnly) return <IconButton type="button" label={`${revealed ? 'Hide' : 'Reveal'} ${subject}`} onClick={toggle} className={className}><Icon aria-hidden="true" /></IconButton>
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

'use client'

import { useEffect, useState } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { FieldError } from '@/components/ui/form'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { fetchExpenseVisibilityPreference } from '@/components/FinancialPrivacy'

// Settings → Privacy (MAINT-07.3). The member's own expense visibility, saved to their account (MIG-032) so it follows
// them across devices. "Always shown" shows their own amounts on My Shows, Recap, Merch and show pages with no Reveal /
// Hide action; "Hidden by default" conceals them and keeps the action, whose effect is temporary (FC-048, QA-017).

type Choice = 'hidden' | 'shown'

export function ExpenseVisibilitySettings() {
  const [saved, setSaved] = useState<Choice | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'unavailable'>('loading')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    void fetchExpenseVisibilityPreference(controller.signal).then((show) => {
      if (controller.signal.aborted) return
      if (show === null) setState('unavailable')
      else { setSaved(show ? 'shown' : 'hidden'); setState('ready') }
    })
    return () => controller.abort()
  }, [])

  const change = async (choice: Choice) => {
    if (choice === saved) return
    const previous = saved
    setSaved(choice)
    setSaving(true)
    setError('')
    try {
      const response = await fetch('/api/profile/expense-visibility', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ show_expenses_by_default: choice === 'shown' }),
      })
      const data = await response.json().catch(() => null)
      if (!response.ok || typeof data?.show_expenses_by_default !== 'boolean') throw new Error()
      setSaved(data.show_expenses_by_default ? 'shown' : 'hidden')
    } catch {
      setSaved(previous)
      setError('Your preference could not be saved. Try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="settings-form settings-form-wide">
      <fieldset className="privacy-group" disabled={state !== 'ready' || saving} aria-busy={saving || state === 'loading'}>
        <legend className="privacy-group-title">Expense visibility</legend>
        <p className="privacy-group-lead" role="status">
          {state === 'loading' ? 'Loading your preference…'
            : state === 'unavailable' ? 'Your preference could not be loaded. Your expense amounts stay hidden until it can be.'
            : saved === 'shown' ? 'Your expense amounts are always shown on My Shows, Recap, Merch and show pages, without a Reveal button.'
            : 'Your expense amounts are hidden by default. Choose Reveal on a page to see them.'}
        </p>
        <SegmentedControl
          label="Expense amounts"
          value={saved ?? 'hidden'}
          onValueChange={(choice) => void change(choice)}
          options={[
            { value: 'hidden', label: 'Hidden by default', icon: <EyeOff aria-hidden="true" /> },
            { value: 'shown', label: 'Always shown', icon: <Eye aria-hidden="true" /> },
          ]}
          className="w-full max-w-full sm:w-96 max-[400px]:[&>label]:px-2 max-[400px]:[&>label]:whitespace-normal max-[400px]:[&>label]:text-center max-[400px]:[&>label]:leading-tight"
        />
        {error && <FieldError>{error}</FieldError>}
        <ul className="privacy-group-notes">
          <li>When amounts are hidden by default, Reveal and Hide on a page are temporary and do not change this setting.</li>
          <li>Your preference applies across all your devices.</li>
          <li>Other members cannot see your expenses.</li>
        </ul>
      </fieldset>
    </div>
  )
}

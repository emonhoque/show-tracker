'use client'

import { useEffect, useState } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { FieldError } from '@/components/ui/form'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { fetchExpenseVisibilityPreference } from '@/components/FinancialPrivacy'

// Settings → Privacy (MAINT-07.3). The member's own "show expenses by default" preference, saved to their account
// (MIG-032) so it follows them across devices. It only decides whether their own amounts start shown on My Shows,
// Recap, Merch and show pages; Reveal and Hide on those pages stay temporary and never change it.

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
            : saved === 'shown' ? 'Your expense amounts are shown by default on My Shows, Recap, Merch and show pages.'
            : 'Your expense amounts are hidden by default.'}
        </p>
        <SegmentedControl
          label="Expense amounts by default"
          value={saved ?? 'hidden'}
          onValueChange={(choice) => void change(choice)}
          options={[
            { value: 'hidden', label: 'Hidden', icon: <EyeOff aria-hidden="true" /> },
            { value: 'shown', label: 'Shown', icon: <Eye aria-hidden="true" /> },
          ]}
          className="w-full sm:w-72"
        />
        {error && <FieldError>{error}</FieldError>}
        <ul className="privacy-group-notes">
          <li>Temporarily revealing or hiding expenses on a page does not change your saved preference.</li>
          <li>Your preference applies across all your devices.</li>
          <li>Other members cannot see your expenses.</li>
        </ul>
      </fieldset>
    </div>
  )
}

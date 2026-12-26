'use client'

import { useEffect, useState } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { FieldError } from '@/components/ui/form'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { cn } from '@/lib/utils'
import { fetchExpenseVisibilityPreference } from '@/components/FinancialPrivacy'
import { SpendingPreview } from '@/components/settings/SettingsPreviews'

// Settings → Privacy (MAINT-07.3). The member's own expense visibility, saved to their account (MIG-032) so it follows
// them across devices. "Always shown" shows their own amounts on Spending, Recap, Merch, show pages and My Shows with no Reveal /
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
    // The choices stay enabled while one saves, so the keyboard keeps its place.
    if (choice === saved || saving) return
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
    <div className="settings-form settings-form-wide privacy-box">
      <fieldset className="privacy-group" disabled={state !== 'ready'} aria-busy={saving || state === 'loading'}>
        <legend className="privacy-group-title">Expense visibility</legend>
        <p className={cn('privacy-group-lead', state === 'loading' && 'min-h-[2lh] sm:min-h-0')} role="status">
          {state === 'loading' ? 'Loading your preference…'
            : state === 'unavailable' ? 'Your preference could not be loaded. Amounts stay hidden until it can be.'
            : saved === 'shown' ? 'Your amounts are always shown to you, on every page that has them.'
            : 'Your amounts stay hidden until you choose Reveal on a page.'}
        </p>
        <SpendingPreview shown={saved === 'shown'} />
        <SegmentedControl
          label="Expense amounts"
          // Neither choice is selected until the saved one is known.
          value={(saved ?? '') as Choice}
          onValueChange={(choice) => void change(choice)}
          options={[
            { value: 'hidden', label: 'Hidden by default', icon: <EyeOff aria-hidden="true" /> },
            { value: 'shown', label: 'Always shown', icon: <Eye aria-hidden="true" /> },
          ]}
          className="w-full max-w-full sm:w-96 max-sm:[&>label]:px-2 max-sm:[&>label]:whitespace-normal max-sm:[&>label]:text-center max-sm:[&>label]:leading-tight"
        />
        {error && <FieldError>{error}</FieldError>}
        <p className="settings-note">Other members never see your expenses.</p>
      </fieldset>
    </div>
  )
}

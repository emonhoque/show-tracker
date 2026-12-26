'use client'

import { useEffect, useState } from 'react'
import { UserCheck, UserX } from 'lucide-react'
import { FieldError } from '@/components/ui/form'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { NamePreview } from '@/components/settings/SettingsPreviews'
import { cn } from '@/lib/utils'

// Settings → Privacy (FT-0305). Whether the member's name may appear outside the application as going to a show, or as
// having been there: on a show image when someone adds the names, and in Discord reminders. Included unless the member opts
// out. Saved to their account (member_preferences) and applied in the database, so an opted-out name is never sent anywhere.
// Their RSVP inside Show Tracker is not affected.

type Choice = 'shared' | 'private'

export function AttendanceNameSettings() {
  const [saved, setSaved] = useState<Choice | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'unavailable'>('loading')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/profile/attendance-name-sharing', { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        const data = await response.json().catch(() => null)
        if (!response.ok || typeof data?.share_attendance_names !== 'boolean') throw new Error()
        setSaved(data.share_attendance_names ? 'shared' : 'private')
        setState('ready')
      })
      .catch(() => { if (!controller.signal.aborted) setState('unavailable') })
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
      const response = await fetch('/api/profile/attendance-name-sharing', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ share_attendance_names: choice === 'shared' }),
      })
      const data = await response.json().catch(() => null)
      if (!response.ok || typeof data?.share_attendance_names !== 'boolean') throw new Error()
      setSaved(data.share_attendance_names ? 'shared' : 'private')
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
        <legend className="privacy-group-title">Your name on show artwork and Discord reminders</legend>
        <p className={cn('privacy-group-lead', state === 'loading' && 'min-h-[3lh] sm:min-h-[2lh]')} role="status">
          {state === 'loading' ? 'Loading your preference…'
            : state === 'unavailable' ? 'Your preference could not be loaded. Whatever you saved before still applies.'
            : saved === 'private' ? 'Your name stays off show artwork and Discord reminders, even when you are Going.'
            : 'Your first name can appear on shared show artwork and in Discord reminders when you are Going or went. One choice covers both.'}
        </p>
        {/* Unknown until it is read: a drawing of the wrong choice would be a statement about the member's name. */}
        <NamePreview included={saved === null ? null : saved === 'shared'} />
        <SegmentedControl
          label="Your name outside Show Tracker"
          // Neither choice is selected until the saved one is known.
          value={(saved ?? '') as Choice}
          onValueChange={(choice) => void change(choice)}
          options={[
            { value: 'shared', label: 'Include my name', icon: <UserCheck aria-hidden="true" /> },
            { value: 'private', label: 'Keep my name out', icon: <UserX aria-hidden="true" /> },
          ]}
          className="w-full max-w-full sm:w-96 max-sm:[&>label]:px-2 max-sm:[&>label]:whitespace-normal max-sm:[&>label]:text-center max-sm:[&>label]:leading-tight"
        />
        {error && <FieldError>{error}</FieldError>}
        <details className="settings-more">
          <summary>What this changes</summary>
          <ul className="privacy-group-notes">
            <li>Show artwork lists first names only, and only when the member making it turns names on.</li>
            <li>Discord reminders have no switch of their own, so this choice decides.</li>
            <li>If you keep your name out, you still count in the total (“+3 more”), just without your name. Your RSVP stays visible to members inside Show Tracker either way.</li>
          </ul>
        </details>
      </fieldset>
    </div>
  )
}

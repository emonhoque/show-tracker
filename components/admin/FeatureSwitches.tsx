'use client'

import { useState } from 'react'
import { Switch } from '@/components/ui/form'
import { IdentityList, IdentityRow } from '@/components/ui/identity-row'
import { useToast } from '@/components/ui/toast'
import { failureText } from '@/lib/failure-text'

export type FeatureSetting = 'enabled' | 'preview'
export interface SwitchWords {
  /** Starts the ids of the rows. */
  id: string
  /** What the state of a switch means, and what is said when it was moved. */
  states: Record<FeatureSetting, Record<'on' | 'off', string>>
  said: Record<FeatureSetting, Record<'on' | 'off', { title: string; description: string }>>
}
export const TRY_AGAIN = 'Something went wrong. Try again.'

/** The two switches of a feature an administrator turns on for everybody: "Available to members", and while that is off "Preview for me". */
export function FeatureSwitches({ words: { id, states, said }, enabled, preview, onChange, save }: {
  words: SwitchWords
  /** null when the setting cannot be read. */
  enabled: boolean | null
  preview: boolean
  onChange: (setting: FeatureSetting, next: boolean) => void
  save: (change: Partial<Record<FeatureSetting, boolean>>) => Promise<unknown>
}) {
  const { showToast } = useToast()
  const [busy, setBusy] = useState<FeatureSetting | null>(null)
  const [error, setError] = useState('')
  // The switch moves at once and goes back if the change is refused.
  const change = async (setting: FeatureSetting, next: boolean) => {
    if (busy) return
    setBusy(setting)
    setError('')
    onChange(setting, next)
    try {
      await save({ [setting]: next })
      showToast({ ...said[setting][next ? 'on' : 'off'], type: 'success', duration: 5000 })
    } catch (caught) {
      onChange(setting, !next)
      setError(failureText(caught, TRY_AGAIN))
    } finally { setBusy(null) }
  }
  const row = (setting: FeatureSetting, title: string, on: boolean) => (
    <IdentityRow
      title={<span id={`${id}-${setting}`}>{title}</span>}
      meta={<span id={`${id}-${setting}-state`}>{states[setting][on ? 'on' : 'off']}</span>}
      // aria-disabled, not disabled: a disabled button would drop the keyboard focus while the change is saved. The ::after makes it a 44px target.
      actions={(
        <Switch checked={on} onCheckedChange={(next) => void change(setting, next)} aria-disabled={busy !== null} aria-busy={busy === setting}
          aria-labelledby={`${id}-${setting}`} aria-describedby={`${id}-${setting}-state`}
          className="after:absolute after:-inset-[11px] aria-disabled:cursor-progress aria-disabled:opacity-50" />
      )}
    />
  )
  return (
    <>
      <IdentityList className="admin-directory">
        {enabled === null
          ? <IdentityRow title="Available to members" meta={<span role="status">The setting could not be read. Apply the latest database update, then reload.</span>} />
          : row('enabled', 'Available to members', enabled)}
        {enabled === false && row('preview', 'Preview for me', preview)}
      </IdentityList>
      {error && <p role="alert" className="settings-error">{error}</p>}
    </>
  )
}

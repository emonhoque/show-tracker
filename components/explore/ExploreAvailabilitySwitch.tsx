'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Switch } from '@/components/ui/form'
import { IdentityList, IdentityRow } from '@/components/ui/identity-row'
import { useToast } from '@/components/ui/toast'
import { failureText } from '@/lib/failure-text'

/**
 * Available to members (V2.2 release decision). Off by default. Off hides every entry and refuses the pages, new progress and the
 * Expert award on the server; what members already did and earned is kept and returns when it is turned on.
 */
export function ExploreAvailabilitySwitch({ enabled, published }: { enabled: boolean | null; published: boolean }) {
  const { showToast } = useToast()
  const router = useRouter()
  // The switch moves at once and goes back if the change is refused; a new value from the server always wins.
  const [on, setOn] = useState(enabled)
  const [known, setKnown] = useState(enabled)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (enabled !== known) {
    setKnown(enabled)
    setOn(enabled)
  }
  const change = async (next: boolean) => {
    if (busy) return
    setBusy(true)
    setError('')
    setOn(next)
    try {
      const response = await fetch('/api/explore/availability', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: next }) })
      const data = await response.json().catch(() => ({})) as { error?: string }
      if (!response.ok) throw new Error(data.error ?? 'Something went wrong. Try again.')
      showToast({ title: next ? 'Explore Show Tracker is on' : 'Explore Show Tracker is off', description: next ? 'Members can see it now.' : 'Hidden from members. Their progress is kept.', type: 'success', duration: 5000 })
      router.refresh()
    } catch (caught) {
      setOn(!next)
      setError(failureText(caught, 'Something went wrong. Try again.'))
    } finally { setBusy(false) }
  }
  const state = on
    ? published ? 'On. Members see Explore on Home and in the account menu.' : 'On. Members see Explore once a guide is published.'
    : 'Off. Explore is hidden from members. Their progress is kept.'
  return (
    <>
      <IdentityList className="admin-directory">
        <IdentityRow
          title={<span id="explore-availability-title">Available to members</span>}
          meta={on === null
            ? <span role="status">The setting could not be read. Apply the latest database update, then reload.</span>
            : <span id="explore-availability-state">{state}</span>}
          // aria-disabled, not disabled: a disabled button would drop the keyboard focus while the change is saved. The ::after makes it a 44px target.
          actions={on !== null && (
            <Switch checked={on} onCheckedChange={(next) => void change(next)} aria-disabled={busy} aria-busy={busy}
              aria-labelledby="explore-availability-title" aria-describedby="explore-availability-state"
              className="after:absolute after:-inset-[11px] aria-disabled:cursor-progress aria-disabled:opacity-50" />
          )}
        />
      </IdentityList>
      {error && <p role="alert" className="settings-error">{error}</p>}
    </>
  )
}

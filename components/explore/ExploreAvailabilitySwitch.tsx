'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { useToast } from '@/components/ui/toast'

/**
 * Enable Explore Show Tracker (V2.2 release decision). Off by default. Off hides every entry and refuses the pages, new progress and the
 * Expert award on the server; what members already did and earned is kept and returns when it is turned on.
 */
export function ExploreAvailabilitySwitch({ enabled }: { enabled: boolean | null }) {
  const { showToast } = useToast()
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (enabled === null) return <p className="explore-empty" role="status">The setting could not be read. Apply the latest database update, then reload.</p>
  const change = async (next: boolean) => {
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/explore/availability', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: next }) })
      const data = await response.json().catch(() => ({})) as { error?: string }
      if (!response.ok) throw new Error(data.error ?? 'Something went wrong. Try again.')
      showToast({ title: next ? 'Explore Show Tracker is on' : 'Explore Show Tracker is off', description: next ? 'Members can see it now.' : 'Hidden from members. Their progress is kept.', type: 'success', duration: 5000 })
      router.refresh()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Something went wrong. Try again.')
    } finally { setBusy(false) }
  }
  return (
    <section className="explore-admin-availability" aria-labelledby="explore-availability-title">
      <h3 id="explore-availability-title" className="explore-admin-heading">Enable Explore Show Tracker</h3>
      <p className="explore-guide-summary">
        {enabled
          ? 'On: members see Explore in the account menu and on Home, and can open the guides and earn Show Tracker Expert.'
          : 'Off: Explore is hidden from members and its pages are not available to them. Progress and achievements already recorded are kept and come back when it is turned on. Administrators can still manage it here.'}
      </p>
      {enabled
        ? <Button variant="outline" onClick={() => void change(false)} loading={busy} disabled={busy}>Turn off</Button>
        : <Button onClick={() => void change(true)} loading={busy} disabled={busy}>Turn on Explore Show Tracker</Button>}
      {error && <p role="alert" className="explore-empty">{error}</p>}
    </section>
  )
}

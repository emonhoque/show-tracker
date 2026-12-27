'use client'

// Venue Management, Guides (DEC-971): whether members see the detailed guides, a preview for the administrator alone, and how complete they are.
// Off, everything about them stays editable, importable and saved.
import { useEffect, useState } from 'react'
import { AdminRecordsLoading } from '@/components/AdminWorkspace'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/form'
import { IdentityList, IdentityRow } from '@/components/ui/identity-row'
import { ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import type { VenueGuidesStatus } from '@/app/api/admin/venue-guides/route'
import { failureText } from '@/lib/failure-text'

type Setting = 'enabled' | 'preview'
const SAID: Record<Setting, Record<'on' | 'off', { title: string; description: string }>> = {
  enabled: {
    on: { title: 'Venue guides are on', description: 'Members can see them now.' },
    off: { title: 'Venue guides are off', description: 'Hidden from members. Everything written is kept.' },
  },
  preview: {
    on: { title: 'Preview is on', description: 'In this browser you see the guides members do not see yet.' },
    off: { title: 'Preview is off', description: 'You see venues as members do.' },
  },
}

export function VenueGuides({ onMissing }: { onMissing: () => void }) {
  const { showToast } = useToast()
  const [status, setStatus] = useState<VenueGuidesStatus | 'failed' | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [busy, setBusy] = useState<Setting | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    const request = new AbortController()
    fetch('/api/admin/venue-guides', { cache: 'no-store', signal: request.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: VenueGuidesStatus | null) => { if (!request.signal.aborted) setStatus(data?.counts ? data : 'failed') })
      .catch(() => { if (!request.signal.aborted) setStatus('failed') })
    return () => request.abort()
  }, [attempt])

  if (status === null) return <AdminRecordsLoading label="Loading guides" />
  if (status === 'failed') return <ErrorState title="Could not read the guides" description="Check your connection and try again." onRetry={() => { setStatus(null); setAttempt((value) => value + 1) }} />

  // The switch moves at once and goes back if the change is refused.
  const change = async (setting: Setting, next: boolean) => {
    if (busy) return
    setBusy(setting)
    setError('')
    setStatus({ ...status, [setting]: next })
    try {
      const response = await fetch('/api/admin/venue-guides', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ [setting]: next }) })
      const data = await response.json().catch(() => ({})) as { error?: string }
      if (!response.ok) throw new Error(data.error ?? 'Something went wrong. Try again.')
      showToast({ ...SAID[setting][next ? 'on' : 'off'], type: 'success', duration: 5000 })
    } catch (caught) {
      setStatus({ ...status, [setting]: !next })
      setError(failureText(caught, 'Something went wrong. Try again.'))
    } finally { setBusy(null) }
  }
  const row = (setting: Setting, title: string, text: string, on: boolean) => (
    <IdentityRow
      title={<span id={`venue-guides-${setting}`}>{title}</span>}
      meta={<span id={`venue-guides-${setting}-state`}>{text}</span>}
      // aria-disabled, not disabled: a disabled button would drop the keyboard focus while the change is saved. The ::after makes it a 44px target.
      actions={(
        <Switch checked={on} onCheckedChange={(next) => void change(setting, next)} aria-disabled={busy !== null} aria-busy={busy === setting}
          aria-labelledby={`venue-guides-${setting}`} aria-describedby={`venue-guides-${setting}-state`}
          className="after:absolute after:-inset-[11px] aria-disabled:cursor-progress aria-disabled:opacity-50" />
      )}
    />
  )
  const { enabled, preview, counts } = status

  return (
    <>
      <p className="admin-card-lede">Stations, parking, entry and official pages of a venue, on its page, in Concert Day and in Festival Mode. While they are off, members see only the address and directions.</p>
      <IdentityList className="admin-directory">
        {enabled === null
          ? <IdentityRow title="Show to members" meta={<span role="status">The setting could not be read. Apply the latest database update, then reload.</span>} />
          : row('enabled', 'Show to members', enabled ? 'On. Every member sees the guides.' : 'Off. Guides are hidden from members and stay saved.', enabled)}
        {enabled === false && row('preview', 'Preview for me', preview ? 'On. In this browser you see the guides; members do not.' : 'Off. You see venues as members do.', preview)}
      </IdentityList>
      {error && <p role="alert" className="settings-error">{error}</p>}
      <h3 className="admin-section-title">How complete they are</h3>
      <dl className="venue-guides-counts">
        {([['Coordinates', counts.coordinates], ['Transit or parking', counts.ways], ['Entry or accessibility', counts.door]] as const).map(([label, count]) => (
          <div key={label}><dt>{label}</dt><dd>{count} of {counts.venues}</dd></div>
        ))}
      </dl>
      <div><Button type="button" variant="outline" onClick={onMissing}>Venues without coordinates</Button></div>
    </>
  )
}

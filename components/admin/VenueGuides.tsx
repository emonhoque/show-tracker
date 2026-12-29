'use client'

// Venue Management, Guides (DEC-971): who sees the detailed guides, with the way to where that is set, and how complete they are.
// Off, everything about them stays editable, importable and saved.
import { useEffect, useState } from 'react'
import { AdminRecordsLoading } from '@/components/AdminWorkspace'
import { AvailableTo } from '@/components/admin/AvailableTo'
import { Button } from '@/components/ui/button'
import { ErrorState } from '@/components/ui/state-panel'
import type { VenueGuidesStatus } from '@/app/api/admin/venue-guides/route'

export function VenueGuides({ onMissing }: { onMissing: () => void }) {
  const [status, setStatus] = useState<VenueGuidesStatus | 'failed' | null>(null)
  const [attempt, setAttempt] = useState(0)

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

  const { available, counts } = status

  return (
    <>
      <p className="admin-card-lede">Stations, parking, entry and official pages of a venue, on its page, in Concert Day and in Festival Mode. While they are off, members see only the address and directions.</p>
      <AvailableTo feature="venue_guides" available={available} />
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

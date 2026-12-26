'use client'

// Venue Management, Stamps (FT-0382): every venue with its Passport stamp on one page, to see them together and change one after the
// other. A stamp opens the same choice as the venue's edit window; here it is saved at once. A placeholder ("TBA") has no stamp to see.

import { useEffect, useState } from 'react'
import { MapPin } from 'lucide-react'
import { AdminRecordsLoading } from '@/components/AdminWorkspace'
import { StampPanel, StampPreview, titleOf, type StampChoice } from '@/components/passport/StampPicker'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { SearchField } from '@/components/ui/search-field'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import { countLabel } from '@/lib/admin-directories'
import { isPlaceholderVenueText } from '@/lib/entities'
import { failureText } from '@/lib/failure-text'
import { useReturnMemory } from '@/lib/navigation-history'
import { useRememberedIn } from '@/lib/page-memory'
import { STAMP_DESIGNS, type StampVenue } from '@/lib/passport-stamps'
import { matchesSearch } from '@/lib/search'

const subjectOf = ({ name, city, country }: StampVenue) => ({ name, city, country: country ?? null })

export function VenueStamps() {
  const { showToast } = useToast()
  const memory = useReturnMemory('admin:venues:stamps')
  const [query, setQuery] = useRememberedIn(memory, 'q', '')
  const [venues, setVenues] = useState<StampVenue[] | 'failed' | null>(null)
  const [read, setRead] = useState(0)
  const [openId, setOpenId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const request = new AbortController()
    fetch('/api/venues/stamps', { cache: 'no-store', signal: request.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { venues?: StampVenue[] } | null) => { if (!request.signal.aborted) setVenues(data?.venues ?? 'failed') })
      .catch(() => { if (!request.signal.aborted) setVenues('failed') })
    return () => request.abort()
  }, [read])

  if (venues === null) return <AdminRecordsLoading label="Loading stamps" />
  if (venues === 'failed') return <ErrorState title="Could not load the stamps" description="Check your connection and try again." onRetry={() => { setVenues(null); setRead((count) => count + 1) }} />

  const real = venues.filter((venue) => !isPlaceholderVenueText(venue.name))
  const searching = query.trim() !== ''
  const listed = real.filter((venue) => matchesSearch([venue.name, venue.city, titleOf(venue.stamp_design)], query))
  const free = STAMP_DESIGNS.length - new Set(venues.map((venue) => venue.stamp_design)).size
  const opened = venues.find((venue) => venue.id === openId)

  const save = async (venue: StampVenue, choice: StampChoice | null) => {
    if (!choice) { setOpenId(null); return }
    setBusy(true)
    setError('')
    try {
      const response = await fetch(`/api/venues/${venue.id}/stamp`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ design: choice.design, swap_with: choice.swap?.id ?? null }),
      })
      const data = await response.json().catch(() => ({}))
      // Somebody else changed them meanwhile: the window stays and offers what is true now.
      if (response.status === 409) setRead((count) => count + 1)
      if (!response.ok) throw new Error(data.error || 'Could not save the stamp.')
      setVenues(venues.map((other) => (other.id === venue.id ? { ...other, stamp_design: choice.design } : other.id === choice.swap?.id ? { ...other, stamp_design: venue.stamp_design } : other)))
      setOpenId(null)
      showToast({
        title: choice.swap ? 'Stamps swapped' : 'Stamp saved', type: 'success', duration: 4000,
        description: `${venue.name}: ${titleOf(choice.design)}.${choice.swap ? ` ${choice.swap.name}: ${titleOf(venue.stamp_design)}.` : ''}`,
      })
    } catch (caught) {
      setError(failureText(caught, 'Could not save the stamp.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="admin-toolbar">
        <SearchField label="Search stamps" placeholder="Venue, city or stamp" value={query} maxLength={100} onValueChange={setQuery} onClear={() => setQuery('')} />
      </div>
      <p className="admin-directory-count" role="status">
        {searching ? `${countLabel(listed.length, 'venue')} ${listed.length === 1 ? 'matches' : 'match'}` : `${countLabel(real.length, 'venue')} · ${countLabel(free, 'design')} not in use`}
      </p>
      {listed.length === 0
        ? searching
          ? <EmptyState plain icon={MapPin} title="No stamps match" description="Try another venue, city or stamp." actionLabel="Clear search" onAction={() => setQuery('')} />
          : <EmptyState icon={MapPin} title="No venues yet" description="A venue gets its stamp when it is added." />
        : (
          <ul className="stamp-wall" aria-label="Venue stamps">
            {listed.map((venue) => (
              <li key={venue.id}>
                <button type="button" className="stamp-tile" onClick={() => { setError(''); setOpenId(venue.id) }}>
                  <span className="sr-only">Change the stamp of </span>
                  <StampPreview design={venue.stamp_design} subject={subjectOf(venue)} />
                  <span className="stamp-tile-name">{venue.name}</span>
                  <span className="stamp-option-venue">{venue.city}</span>
                  <span className="stamp-option-venue">{titleOf(venue.stamp_design)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      <Dialog open={opened !== undefined} onOpenChange={(open) => { if (!open && !busy) setOpenId(null) }}>
        {opened && (
          <DialogContent size="complex" busy={busy}>
            {/* A new panel when the venue's own stamp changed underneath, so its selection starts from what is true. */}
            <StampPanel key={`${opened.id}-${opened.stamp_design}`} venueId={opened.id} subject={subjectOf(opened)} current={opened.stamp_design} venues={venues} choice={null}
              saving={{ busy, error }} onChoose={(choice) => void save(opened, choice)} onBack={() => setOpenId(null)} />
          </DialogContent>
        )}
      </Dialog>
    </>
  )
}

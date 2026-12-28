'use client'

// Choosing existing shows for an event group: the reading, the filters, the choice and the save, shared by the Add shows dialog and an
// empty group's own page. It opens on the shows without a group; the ones in another group are one filter away and move only after a
// question that names them (MoveShowsDialog). Lists at most 30 matches at a time; the search finds the others. Only the shows' group changes.

import { useEffect, useState } from 'react'
import { MoveShowsDialog } from '@/components/groups/MoveShowsDialog'
import { CheckboxField } from '@/components/ui/form'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { NativeSelect } from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { failureText } from '@/lib/failure-text'
import { addShowsToGroup, type MoveQuestion, type MovingShow } from '@/lib/group-membership'
import { showPlace, type VenuePlace } from '@/lib/place-label'
import { formatUserTime } from '@/lib/time'

interface Candidate {
  id: string
  title: string
  date_time: string
  venue: string
  city: string
  venue_place?: VenuePlace | null
  zone?: { time_zone: string | null } | null
  /** The group it is in now, for a show that would move. */
  group?: { id: string; name: string } | null
}

type Scope = 'none' | 'other'
type When = 'all' | 'upcoming' | 'past'

export function useSeriesShowPicker({ active, seriesId, onAdded }: { active: boolean; seriesId: string; onAdded: (count: number) => void }) {
  const [query, setQuery] = useState('')
  const [candidates, setCandidates] = useState<Candidate[] | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [selected, setSelected] = useState<ReadonlyMap<string, Candidate>>(new Map())
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [scope, setScope] = useState<Scope>('none')
  const [when, setWhen] = useState<When>('all')
  const [more, setMore] = useState(false)
  /** The shows the server says are in other groups, while the administrator is asked about them. */
  const [moving, setMoving] = useState<MoveQuestion | null>(null)

  useEffect(() => {
    if (!active) return
    const request = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/api/series/${seriesId}/candidates?q=${encodeURIComponent(query)}&in=${scope}&when=${when}`, { signal: request.signal })
        if (!response.ok) throw new Error('search failed')
        const body = await response.json()
        setCandidates(body.shows ?? [])
        setMore(body.more === true)
        setLoadFailed(false)
      } catch {
        if (!request.signal.aborted) setLoadFailed(true)
      }
    }, query ? 250 : 0)
    return () => {
      clearTimeout(timer)
      request.abort()
    }
  }, [active, query, scope, when, seriesId])

  const toggle = (show: Candidate) => setSelected((current) => {
    const next = new Map(current)
    if (!next.delete(show.id)) next.set(show.id, show)
    return next
  })

  /** `confirmed` are the moves the administrator just agreed to; without them the server asks first. */
  const save = async (confirmed: readonly MovingShow[] = []) => {
    setError('')
    setSaving(true)
    try {
      const result = await addShowsToGroup(seriesId, [...selected.keys()], confirmed.map((show) => ({ show_id: show.id, from: show.group.id })))
      if (result.status === 'confirm') { setMoving(result.question); return }
      setMoving(null)
      onAdded(result.added)
    } catch (caught) {
      setError(failureText(caught, 'Could not add the shows'))
    } finally {
      setSaving(false)
    }
  }

  const saveLabel = saving ? 'Adding…' : selected.size > 0 ? `Add ${selected.size} show${selected.size === 1 ? '' : 's'}` : 'Add shows'
  const unfiltered = !query && scope === 'none' && when === 'all'
  return { query, setQuery, scope, setScope, when, setWhen, unfiltered, candidates, more, loadFailed, selected, toggle, saving, save, saveLabel, error, moving, stopMoving: () => { setMoving(null); setError('') } }
}

type Picker = ReturnType<typeof useSeriesShowPicker>

/** Which shows are listed: without a group or in another one, and when they are. */
export function SeriesShowFilters({ picker }: { picker: Picker }) {
  return (
    <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
      <SegmentedControl<Scope> label="Shows to list" value={picker.scope} onValueChange={picker.setScope}
        options={[{ value: 'none', label: 'Without a group' }, { value: 'other', label: 'In another group' }]} />
      <NativeSelect aria-label="When" value={picker.when} onChange={(event) => picker.setWhen(event.target.value as When)}>
        <option value="all">Any date</option>
        <option value="upcoming">Upcoming</option>
        <option value="past">Past</option>
      </NativeSelect>
    </div>
  )
}

/** The question before a show leaves another group. */
export function SeriesShowMoves({ picker }: { picker: Picker }) {
  return picker.moving && (
    <MoveShowsDialog question={picker.moving} others={picker.selected.size - picker.moving.moving.length} busy={picker.saving} error={picker.error}
      onCancel={picker.stopMoving} onConfirm={() => void picker.save(picker.moving!.moving)} />
  )
}

/** The list itself, with its loading, failed and empty states. */
export function SeriesShowList({ picker, limit = Number.POSITIVE_INFINITY }: { picker: Picker; limit?: number }) {
  const { query, scope, when, candidates, more, loadFailed, selected, toggle } = picker
  if (loadFailed) return <p role="alert" className="text-sm text-muted-foreground">Could not load shows. Change the search to try again.</p>
  if (candidates === null) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
        <Spinner />
        Loading shows…
      </p>
    )
  }
  const empty = query || when !== 'all'
    ? `No shows ${scope === 'none' ? 'without a group' : 'in another group'} match.`
    : scope === 'none' ? 'Every show already belongs to a group. In another group lists them.' : 'No show is in another group.'
  // A chosen show stays listed whatever the search, the filter or the limit, so nothing is added out of sight.
  const elsewhere = [...selected.values()].filter((show) => !candidates.some((candidate) => candidate.id === show.id))
  const listed = candidates.filter((show, index) => index < limit || selected.has(show.id))
  return (
    <>
      {elsewhere.length + listed.length > 0 && (
        <ul className="grid gap-0.5">
          {[...elsewhere, ...listed].map((show) => (
            <li key={show.id}>
              <CheckboxField checked={selected.has(show.id)} onChange={() => toggle(show)}
                label={show.title}
                description={`${formatUserTime(show.date_time, '', show.zone?.time_zone)} · ${show.venue}, ${showPlace(show)}${show.group ? ` · In ${show.group.name}` : ''}`} />
            </li>
          ))}
        </ul>
      )}
      {candidates.length === 0 && <p className="text-sm text-muted-foreground">{empty}</p>}
      {more && listed.length === candidates.length && <p className="text-sm text-muted-foreground">Only the first {candidates.length} are listed. Search for a title, venue, city or act to find others.</p>}
    </>
  )
}

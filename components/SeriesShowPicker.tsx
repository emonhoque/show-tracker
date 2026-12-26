'use client'

// Choosing ungrouped shows for an event group: the reading, the choice and the save, shared by the Add shows dialog and an empty
// group's own page. Lists at most 30 matches at a time (newest first); the search finds an older show. Only the shows' group changes.

import { useEffect, useState } from 'react'
import { CheckboxField } from '@/components/ui/form'
import { Spinner } from '@/components/ui/spinner'
import { failureText } from '@/lib/failure-text'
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
}

export function useSeriesShowPicker({ active, seriesId, onAdded }: { active: boolean; seriesId: string; onAdded: (count: number) => void }) {
  const [query, setQuery] = useState('')
  const [candidates, setCandidates] = useState<Candidate[] | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!active) return
    const request = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/api/series/${seriesId}/candidates?q=${encodeURIComponent(query)}`, { signal: request.signal })
        if (!response.ok) throw new Error('search failed')
        const body = await response.json()
        setCandidates(body.shows ?? [])
        setLoadFailed(false)
      } catch {
        if (!request.signal.aborted) setLoadFailed(true)
      }
    }, query ? 250 : 0)
    return () => {
      clearTimeout(timer)
      request.abort()
    }
  }, [active, query, seriesId])

  const toggle = (id: string) => setSelected((current) => {
    const next = new Set(current)
    if (!next.delete(id)) next.add(id)
    return next
  })

  const save = async () => {
    setError('')
    setSaving(true)
    try {
      const response = await fetch(`/api/series/${seriesId}/shows`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ show_ids: [...selected] }),
      })
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || 'Could not add the shows')
      onAdded(selected.size)
    } catch (caught) {
      setError(failureText(caught, 'Could not add the shows'))
    } finally {
      setSaving(false)
    }
  }

  const saveLabel = saving ? 'Adding…' : selected.size > 0 ? `Add ${selected.size} show${selected.size === 1 ? '' : 's'}` : 'Add shows'
  return { query, setQuery, candidates, loadFailed, selected, toggle, saving, save, saveLabel, error }
}

/** The list itself, with its loading, failed and empty states. */
export function SeriesShowList({ picker, limit = Number.POSITIVE_INFINITY }: { picker: ReturnType<typeof useSeriesShowPicker>; limit?: number }) {
  const { query, candidates, loadFailed, selected, toggle } = picker
  if (loadFailed) return <p role="alert" className="text-sm text-muted-foreground">Could not load shows. Change the search to try again.</p>
  if (candidates === null) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
        <Spinner />
        Loading shows…
      </p>
    )
  }
  if (candidates.length === 0) return <p className="text-sm text-muted-foreground">{query ? 'No ungrouped shows match that search.' : 'Every show already belongs to a group.'}</p>
  // A chosen show stays listed whatever the limit, so nothing is added out of sight.
  return (
    <ul className="grid gap-0.5">
      {candidates.filter((show, index) => index < limit || selected.has(show.id)).map((show) => (
        <li key={show.id}>
          <CheckboxField checked={selected.has(show.id)} onChange={() => toggle(show.id)}
            label={show.title}
            description={`${formatUserTime(show.date_time, '', show.zone?.time_zone)} · ${show.venue}, ${showPlace(show)}`} />
        </li>
      ))}
    </ul>
  )
}

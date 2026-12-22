'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, Check, ListChecks, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { CheckboxField } from '@/components/ui/form'
import { PageTitleBar } from '@/components/ui/page-title-bar'
import { SearchField } from '@/components/ui/search-field'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { formatUserTime } from '@/lib/time'
import './bucket-list.css'

interface Entry {
  artist_id: string
  artist_name: string
  created_at: string
  alerts: boolean
  completed_at: string | null
  completed_time_zone: string | null
  seen_before: boolean
  upcoming: Array<{ id: string; title: string; date_time: string; venue: string; city: string; venue_time_zone: string | null; going: boolean }>
}
interface Found { id: string; artist_name: string; disambiguation: string | null }

/**
 * The artist bucket list (FT-0140, D-19): the member's own, private list of artists to see. An entry completes by itself once
 * the member's confirmed attendance includes the artist after they listed them; an artist already seen can be listed to see
 * again. Alerts are per artist and off until switched on. Independent of tracking and follows.
 */
export function BucketList() {
  const [state, setState] = useState<{ phase: 'loading' } | { phase: 'error' } | { phase: 'ready'; entries: Entry[]; max: number }>({ phase: 'loading' })
  const [typed, setTyped] = useState('')
  const [found, setFound] = useState<Found[] | null>(null)
  const [problem, setProblem] = useState('')

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/bucket-list', { headers: { 'Cache-Control': 'no-cache' } })
      const data = await response.json().catch(() => null)
      if (!response.ok || !Array.isArray(data?.entries)) throw new Error('load')
      setState({ phase: 'ready', entries: data.entries, max: data.max })
    } catch { setState({ phase: 'error' }) }
  }, [])
  useEffect(() => { queueMicrotask(() => void load()) }, [load])

  useEffect(() => {
    const term = typed.trim()
    if (!term) { queueMicrotask(() => setFound(null)); return }
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/api/bucket-list/artists?q=${encodeURIComponent(term)}`, { signal: controller.signal })
        const data = await response.json().catch(() => null)
        if (response.ok && Array.isArray(data?.artists)) setFound(data.artists)
      } catch { /* a newer search replaced this one */ }
    }, 300)
    return () => { clearTimeout(timer); controller.abort() }
  }, [typed])

  const call = async (url: string, init: RequestInit, failure: string) => {
    setProblem('')
    try {
      const response = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json' } })
      if (!response.ok) throw new Error(((await response.json().catch(() => ({}))) as { error?: string }).error || failure)
      await load()
      return true
    } catch (error) { setProblem(error instanceof Error ? error.message : failure); return false }
  }
  const add = async (artist: Found) => {
    if (await call('/api/bucket-list', { method: 'POST', body: JSON.stringify({ artist_id: artist.id }) }, 'Could not add the artist.')) { setTyped(''); setFound(null) }
  }
  const listed = state.phase === 'ready' ? new Set(state.entries.map((entry) => entry.artist_id)) : new Set<string>()
  const open = state.phase === 'ready' ? state.entries.filter((entry) => !entry.completed_at) : []
  const done = state.phase === 'ready' ? state.entries.filter((entry) => entry.completed_at) : []

  const row = (entry: Entry) => (
    <li key={entry.artist_id} className="bucket-row">
      <div className="bucket-main">
        <Link className="bucket-name" href={`/artists/${entry.artist_id}`}>{entry.artist_name}</Link>
        {entry.completed_at ? (
          <p className="bucket-note"><Check aria-hidden="true" /> Seen {formatUserTime(entry.completed_at, '', entry.completed_time_zone)}</p>
        ) : entry.upcoming.length ? (
          <ul className="bucket-shows" aria-label={`Upcoming shows with ${entry.artist_name}`}>
            {entry.upcoming.map((show) => (
              <li key={show.id}><Link href={`/shows/${show.id}`}>{show.title}</Link>
                <span className="bucket-note"> · {formatUserTime(show.date_time, '', show.venue_time_zone)} · {show.venue}{show.going ? ' · You’re going' : ''}</span></li>
            ))}
          </ul>
        ) : (
          <p className="bucket-note">No upcoming show yet.{entry.seen_before ? ' You have seen them before.' : ''}</p>
        )}
        {entry.seen_before && !entry.completed_at && entry.upcoming.length > 0 && <p className="bucket-note">You have seen them before.</p>}
      </div>
      <div className="bucket-actions">
        {!entry.completed_at && (
          <CheckboxField label="Alert me" description="When a new show lists them."
            checked={entry.alerts}
            onChange={(event) => void call(`/api/bucket-list/${entry.artist_id}`, { method: 'PATCH', body: JSON.stringify({ alerts: event.target.checked }) }, 'Could not change the alert.')} />
        )}
        <Button type="button" variant="ghost" size="sm" onClick={() => void call(`/api/bucket-list/${entry.artist_id}`, { method: 'DELETE' }, 'Could not remove the artist.')}>
          <Trash2 aria-hidden="true" />Remove<span className="sr-only"> {entry.artist_name}</span>
        </Button>
      </div>
    </li>
  )

  return (
    <main id="main-content" tabIndex={-1} className="show-page bucket-list">
      <PageTitleBar title="Bucket list" />
      <Button asChild variant="ghost" className="bucket-back"><Link href="/music"><ArrowLeft aria-hidden="true" />Music</Link></Button>
      <p className="bucket-lead">Artists you want to see. Only you can see this list. An artist is ticked off on its own once your confirmed attendance includes them. Alerts are off until you switch them on for an artist.</p>
      <SearchField label="Find an artist to add" value={typed} onValueChange={setTyped} placeholder="Search artists" />
      {found && (
        <ul className="bucket-found" aria-label="Matching artists">
          {found.length === 0 && <li className="bucket-note">No artist by that name in Show Tracker yet.</li>}
          {found.map((artist) => (
            <li key={artist.id}>
              <span>{artist.artist_name}{artist.disambiguation ? ` · ${artist.disambiguation}` : ''}</span>
              {listed.has(artist.id)
                ? <span className="bucket-note">On your list</span>
                : <Button type="button" size="sm" variant="outline" onClick={() => void add(artist)}><Plus aria-hidden="true" />Add<span className="sr-only"> {artist.artist_name}</span></Button>}
            </li>
          ))}
        </ul>
      )}
      {problem && <p role="alert" className="bucket-problem">{problem}</p>}
      {state.phase === 'loading' && <Skeleton className="h-24 w-full" />}
      {state.phase === 'error' && <ErrorState title="Could not load your bucket list" description="Check your connection and try again." onRetry={() => { setState({ phase: 'loading' }); void load() }} />}
      {state.phase === 'ready' && state.entries.length === 0 && (
        <EmptyState icon={ListChecks} title="Nothing on your list yet" description="Search for an artist above, or use “Add to bucket list” on an artist’s page." />
      )}
      {open.length > 0 && <ul className="bucket-entries motion-arrive" aria-label="Still to see">{open.map(row)}</ul>}
      {done.length > 0 && (<><h2 className="bucket-heading">Seen</h2><ul className="bucket-entries motion-arrive">{done.map(row)}</ul></>)}
    </main>
  )
}

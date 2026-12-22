'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { ArrowRight, Bell, BellOff, Check, ListChecks, MoreHorizontal, Trash2 } from 'lucide-react'
import { ArtistFinder, type ArtistChoice } from '@/components/artists/ArtistFinder'
import { Badge } from '@/components/ui/badge'
import { IconButton } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { IdentityThumb } from '@/components/ui/identity-row'
import { Skeleton } from '@/components/ui/skeleton'
import { ErrorState, EmptyState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import { formatUserTime } from '@/lib/time'
import './bucket-list.css'

interface Entry {
  artist_id: string
  artist_name: string
  image_url: string | null
  created_at: string
  alerts: boolean
  completed_at: string | null
  completed_time_zone: string | null
  seen_before: boolean
  upcoming: Array<{ id: string; title: string; date_time: string; venue: string; city: string; venue_time_zone: string | null; going: boolean }>
}

/**
 * The artist bucket list (FT-0140, D-19): the member's own, private list of artists to see, beside Goals. An entry completes by itself
 * once the member's confirmed attendance includes the artist after they listed them; an artist already seen can be listed to see
 * again. Alerts are per artist and off until switched on. Independent of tracking and follows.
 */
export function BucketList() {
  const [state, setState] = useState<{ phase: 'loading' } | { phase: 'error' } | { phase: 'ready'; entries: Entry[]; max: number }>({ phase: 'loading' })
  const [typed, setTyped] = useState('')
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)
  const { showToast } = useToast()

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/bucket-list', { headers: { 'Cache-Control': 'no-cache' } })
      const data = await response.json().catch(() => null)
      if (!response.ok || !Array.isArray(data?.entries)) throw new Error('load')
      setState({ phase: 'ready', entries: data.entries, max: data.max })
    } catch { setState({ phase: 'error' }) }
  }, [])
  useEffect(() => { queueMicrotask(() => void load()) }, [load])

  const call = async (url: string, init: RequestInit, failure: string) => {
    if (busy) return false
    setBusy(true); setProblem('')
    try {
      const response = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json' } })
      if (!response.ok) throw new Error(((await response.json().catch(() => ({}))) as { error?: string }).error || failure)
      await load()
      return true
    } catch (error) { setProblem(error instanceof Error ? error.message : failure); return false } finally { setBusy(false) }
  }
  const add = async (artist: ArtistChoice) => {
    if (!await call('/api/bucket-list', { method: 'POST', body: JSON.stringify({ artist_id: artist.id }) }, 'Could not add the artist.')) return
    setTyped('')
    searchRef.current?.focus()
    showToast({ title: 'Added to your bucket list', description: artist.artist_name, type: 'success', duration: 3500 })
  }
  const setAlerts = async (entry: Entry, alerts: boolean) => {
    if (await call(`/api/bucket-list/${entry.artist_id}`, { method: 'PATCH', body: JSON.stringify({ alerts }) }, 'Could not change the alert.')) {
      showToast({ title: alerts ? 'Alerts on' : 'Alerts off', description: alerts ? `You will hear when a new show lists ${entry.artist_name}.` : entry.artist_name, type: 'success', duration: 3500 })
    }
  }
  const remove = async (entry: Entry) => {
    if (await call(`/api/bucket-list/${entry.artist_id}`, { method: 'DELETE' }, 'Could not remove the artist.')) {
      showToast({ title: 'Removed from your bucket list', description: entry.artist_name, type: 'success', duration: 3500 })
      searchRef.current?.focus({ preventScroll: true })
    }
  }

  const entries = state.phase === 'ready' ? state.entries : []
  const listed = new Set(entries.map((entry) => entry.artist_id))
  const open = entries.filter((entry) => !entry.completed_at)
  const done = entries.filter((entry) => entry.completed_at).sort((a, b) => b.completed_at!.localeCompare(a.completed_at!))
  const full = state.phase === 'ready' && entries.length >= state.max

  const row = (entry: Entry) => (
    <li key={entry.artist_id} className="bucket-row">
      <IdentityThumb src={entry.image_url} />
      <div className="bucket-main">
        <p className="bucket-title">
          <Link className="bucket-name" href={`/artists/${entry.artist_id}`}>{entry.artist_name}</Link>
          {!entry.completed_at && entry.alerts && <Badge variant="outline"><Bell aria-hidden="true" />Alerts on</Badge>}
        </p>
        {entry.completed_at ? (
          <p className="bucket-note"><Check aria-hidden="true" /> Seen {formatUserTime(entry.completed_at, '', entry.completed_time_zone)}</p>
        ) : entry.upcoming.length > 0 ? (
          <ul className="bucket-shows" aria-label={`Upcoming shows with ${entry.artist_name}`}>
            {entry.upcoming.map((show) => (
              <li key={show.id}><Link href={`/shows/${show.id}`}>{show.title}</Link>
                <span className="bucket-note">{formatUserTime(show.date_time, '', show.venue_time_zone)} · {show.venue}{show.going ? ' · You’re going' : ''}</span></li>
            ))}
          </ul>
        ) : <p className="bucket-note">No upcoming show yet.</p>}
        {entry.seen_before && !entry.completed_at && <p className="bucket-note">You have seen them before.</p>}
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton label={`More options for ${entry.artist_name}`} size="icon" variant="ghost"><MoreHorizontal aria-hidden="true" /></IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem asChild><Link href={`/artists/${entry.artist_id}`}><ArrowRight />Open artist page</Link></DropdownMenuItem>
          {!entry.completed_at && (
            <DropdownMenuItem onSelect={() => void setAlerts(entry, !entry.alerts)}>
              {entry.alerts ? <><BellOff />Turn off alerts</> : <><Bell />Alert me about new shows</>}
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => void remove(entry)}><Trash2 />Remove from bucket list</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  )

  return (
    <section className="bucket-list" aria-label="Your bucket list" aria-busy={busy || undefined}>
      <p className="bucket-lead">Only you can see this list. An artist moves to Seen once you attend a show with them.</p>
      {full
        ? <p className="bucket-lead">Your list is full ({entries.length} artists). Remove one to add another.</p>
        : <ArtistFinder ref={searchRef} label="Find an artist to add" value={typed} onValueChange={setTyped} action="Add" onPick={(artist) => void add(artist)}
            note={(id) => (listed.has(id) ? 'On your list' : null)} />}
      {problem && <p role="alert" className="bucket-problem">{problem}</p>}
      {state.phase === 'loading' && <Skeleton className="h-24 w-full" />}
      {state.phase === 'error' && <ErrorState title="Could not load your bucket list" description="Check your connection and try again." onRetry={() => { setState({ phase: 'loading' }); void load() }} />}
      {state.phase === 'ready' && entries.length === 0 && (
        <EmptyState icon={ListChecks} title="Nothing on your list yet" description="Search for an artist above, or use “Add to bucket list” on an artist’s page." />
      )}
      {entries.length > 0 && (
        <>
          <h2 className="bucket-heading">Still to see{open.length > 0 && <span> {open.length}</span>}</h2>
          {open.length > 0
            ? <ul className="bucket-entries motion-arrive">{open.map(row)}</ul>
            : <p className="bucket-note">You have seen everyone on your list.</p>}
        </>
      )}
      {done.length > 0 && <><h2 className="bucket-heading">Seen<span> {done.length}</span></h2><ul className="bucket-entries motion-arrive">{done.map(row)}</ul></>}
    </section>
  )
}

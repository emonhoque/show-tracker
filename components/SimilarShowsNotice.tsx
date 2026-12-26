'use client'

// FT-0056: a notice in Add Show when a similar show is already in Show Tracker. It informs and never blocks: saving
// stays possible, so a second show on the same day is not in the way. Any member's show counts (every member can see
// every show). A failed read shows nothing: the notice is advisory.
import Link from '@/components/PressLink'
import { useEffect, useMemo, useState } from 'react'
import { Alert } from '@/components/ui/alert'
import { isCalendarDay } from '@/lib/show-calendar'
import { findSimilarShows, type SimilarShowRow } from '@/lib/show-similar'
import { formatShowClock, formatUserTime } from '@/lib/time'
import type { ShowArtist } from '@/lib/types'

const LINEUP_SHOWN = 4

interface SimilarShowsNoticeProps {
  /** The date as typed, `yyyy-MM-dd` when complete. */
  date: string
  title: string
  time: string
  venue: string
  city: string
  venueId: string | null
  showArtists: readonly ShowArtist[]
}

export function SimilarShowsNotice({ date, title, time, venue, city, venueId, showArtists }: SimilarShowsNoticeProps) {
  const day = isCalendarDay(date) ? date : null
  const [read, setRead] = useState<{ day: string; rows: SimilarShowRow[] } | null>(null)

  useEffect(() => {
    if (!day) return
    const controller = new AbortController()
    fetch(`/api/shows/similar?date=${day}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) return
        const body = await response.json() as { shows?: SimilarShowRow[] }
        setRead({ day, rows: Array.isArray(body.shows) ? body.shows : [] })
      })
      .catch(() => {})
    return () => controller.abort()
  }, [day])

  const matches = useMemo(() => {
    if (!day || read?.day !== day) return []
    return findSimilarShows(
      { date: day, title, time, venue, city, venue_id: venueId, artists: showArtists.map((entry) => ({ name: entry.artist, artist_id: entry.artist_id ?? null })) },
      read.rows,
    )
  }, [day, read, title, time, venue, city, venueId, showArtists])

  const heading = matches.length === 0 ? ''
    : matches.length === 1 ? 'A similar show is already in Show Tracker'
    : `${matches.length} similar shows are already in Show Tracker`

  // The status line stays mounted, so a notice that appears later is announced politely. The visible notice carries an
  // icon and words, so it is not told by colour alone, and is kept out of the announcement so it is not read twice.
  return (
    <>
      <p role="status" data-slot="similar-shows-status" className="sr-only">{heading && `${heading}. You can still add yours.`}</p>
      {matches.length > 0 && (
        <Alert tone="warning" className="wrap-anywhere" aria-live="off">
          <p className="font-medium">{heading}</p>
          <p className="mt-1 text-muted-foreground">
            Check before adding. If yours is a different show, such as a second one that day, add it anyway.
          </p>
          <ul className="mt-2 grid gap-2">
            {matches.map((match) => (
              <li key={match.id} className="min-w-0 rounded-control border border-border bg-background p-2">
                <p className="text-xs font-medium text-muted-foreground">
                  {match.kind === 'confirmed' ? 'Looks like the same show' : 'Possible match'}
                  {' · '}
                  {match.reasons[0].charAt(0).toUpperCase() + match.reasons[0].slice(1)}
                </p>
                <Link href={match.path} target="_blank" rel="noopener" className="flex min-h-11 items-center font-medium text-primary underline-offset-2 hover:underline">
                  {match.title}<span className="sr-only"> (opens in a new tab)</span>
                </Link>
                <p>{formatUserTime(match.date_time, '', match.time_zone)}, {formatShowClock(match.date_time, match.time_local, match.time_zone)} · {match.venue}, {match.city}</p>
                {match.lineup.length > 0 && (
                  <p className="text-muted-foreground">
                    {match.lineup.slice(0, LINEUP_SHOWN).join(', ')}
                    {match.lineup.length > LINEUP_SHOWN ? ` and ${match.lineup.length - LINEUP_SHOWN} more` : ''}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </Alert>
      )}
    </>
  )
}

'use client'

import { useState } from 'react'
import Image from 'next/image'
import Link from '@/components/PressLink'
import { Check, Music } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { ShowArtist } from '@/lib/types'
import { artistPath, isSpotifyArtistUrl, isTrustedArtworkUrl } from '@/lib/entities'
import { distinctArtistCount } from '@/lib/series'
import { displayPerformances, performanceText, tagLabel, type DisplayPerformance } from '@/lib/lineup-display'

const roles = [
  ['Headliner', 'Headliner'],
  ['Support', 'Support'],
  ['Local', 'Local support'],
] as const

// 36px tall, the documented dense chip size (MAINT-15 D-05): every linked chip is a comfortable target. No fill: an artist is a name
// with its picture; only a link shows a background, on hover.
const artistClass = 'inline-flex min-h-9 min-w-0 items-center gap-1.5 rounded-chip px-1.5 py-1 text-sm font-medium'
const linkClass = `${artistClass} hover:bg-accent`
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A longer lineup (up to 200) shows this many names, headliners first, until the reader asks for all of them. */
export const LINEUP_PREVIEW = 12

/**
 * The lineup by billing, in the order members set (Phase 6). A linked entry opens its artist page; an unresolved entry
 * keeps the V1 behaviour (its Spotify page when it has a genuine Spotify artist URL, otherwise plain text), so nothing
 * links to a page that does not exist. Artwork renders only from the trusted hosts.
 */
export function ShowLineup({ artists, note, seen }: {
  artists: ShowArtist[]
  /** Optional muted text after a name, such as the days a festival act plays (FT-0167). */
  note?: (artist: ShowArtist) => string | null
  /** The entries the signed-in member saw (their own Artists Seen, FT-0379): each set then says whether they saw it. */
  seen?: ReadonlySet<string> | null
}) {
  const [all, setAll] = useState(false)
  // One or two hidden names are not worth a button.
  const long = artists.length > LINEUP_PREVIEW + 2
  // A back-to-back set is one item with two or more names (FT-0066); every other entry is an item of its own.
  const performances = displayPerformances(artists)
  const billed = roles.flatMap(([position]) => performances.filter((performance) => performance.position === position))
  const names = (list: DisplayPerformance[]) => list.reduce((sum, performance) => sum + performance.entries.length, 0)
  // The preview keeps whole sets: a joint set is never cut between its artists.
  const limit = long && !all ? LINEUP_PREVIEW : Infinity
  const namesBefore = billed.map((_, index) => names(billed.slice(0, index)))
  const shown = billed.filter((_, index) => namesBefore[index] < limit)

  const chip = (artist: ShowArtist, index: number, tag: string | null) => {
    const content = (
      <>
        {artist.image_url && isTrustedArtworkUrl(artist.image_url) ? (
          <Image src={artist.image_url} alt="" width={18} height={18} className="size-[18px] shrink-0 rounded-full object-cover" />
        ) : (
          <Music aria-hidden="true" className="size-[18px] shrink-0 text-muted-foreground" />
        )}
        <span className="min-w-0 [overflow-wrap:anywhere]">{artist.artist}</span>
        {note?.(artist) && <span className="min-w-0 text-xs font-normal text-muted-foreground">{note(artist)}</span>}
        {tag && <span className="shrink-0 text-xs font-normal text-muted-foreground">{tag}</span>}
      </>
    )
    const key = `${artist.artist_id || artist.spotify_id || artist.artist}-${index}`
    if (typeof artist.artist_id === 'string' && UUID.test(artist.artist_id)) {
      return <Link key={key} href={artistPath({ id: artist.artist_id, slug: artist.artist_slug })} className={linkClass} prefetch={false}>{content}</Link>
    }
    return isSpotifyArtistUrl(artist.spotify_url) ? (
      <a key={key} href={artist.spotify_url} target="_blank" rel="noopener noreferrer" className={linkClass}>
        {content}
      </a>
    ) : (
      <span key={key} className={artistClass}>{content}</span>
    )
  }

  /** A set and whether the member saw it; without a selection to show, the set alone. A back-to-back set is one. */
  const marked = (performance: DisplayPerformance, set: React.ReactNode) => {
    const ids = performance.entries.flatMap((entry) => entry.entry_id ?? [])
    if (!seen || ids.length === 0) return set
    const saw = ids.some((id) => seen.has(id))
    return (
      <span key={performance.key} className="lineup-set" data-seen={saw}>
        {set}
        {saw ? <span className="lineup-mark"><Check aria-hidden="true" /><span className="sr-only">seen</span></span> : <span className="lineup-mark">not seen</span>}
      </span>
    )
  }

  return (
    <div className="space-y-2">
    <dl className="space-y-2">
      {roles.map(([position, label]) => {
        const group = shown.filter((performance) => performance.position === position)
        if (!group.length) return null

        return (
          <div key={position} data-role={position} className="grid grid-cols-[5rem_minmax(0,1fr)] items-start gap-2">
            <dt className="pt-2.5 text-[0.6875rem] font-label leading-body tracking-label text-muted-foreground uppercase">{label}</dt>
            <dd className="flex flex-wrap gap-1.5">
              {group.map((performance, at) => marked(performance, performance.entries.length === 1 ? chip(performance.entries[0], at, performance.tag ? performance.tag : null) : (
                // One joint set: its artists side by side, joined by "b2b". A set label sits beside the artist it was set on.
                <span key={performance.key} role="group" aria-label={performanceText(performance)} data-b2b="true"
                  className="inline-flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1">
                  {performance.entries.map((artist, index) => (
                    <span key={`${artist.entry_id ?? artist.artist}-${index}`} className="inline-flex min-w-0 items-center gap-1.5">
                      {index > 0 && <span aria-hidden="true" className="text-xs font-label uppercase text-muted-foreground">b2b</span>}
                      {chip(artist, index, tagLabel(artist.set_tag) || null)}
                    </span>
                  ))}
                </span>
              )))}
            </dd>
          </div>
        )
      })}
    </dl>
    {long && (
      <Button type="button" variant="ghost" size="sm" className="-ms-2.5" aria-expanded={all} onClick={() => setAll(!all)}>
        {all ? 'Show fewer' : `Show all ${distinctArtistCount(artists)} artists`}
      </Button>
    )}
    </div>
  )
}

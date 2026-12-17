'use client'

import { useState } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { Music } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { ShowArtist } from '@/lib/types'
import { artistPath, isSpotifyArtistUrl, isTrustedArtworkUrl } from '@/lib/entities'

const roles = [
  ['Headliner', 'Headliner'],
  ['Support', 'Support'],
  ['Local', 'Local support'],
] as const

// 36px tall, the documented dense chip size (MAINT-15 D-05): every linked chip is a comfortable target.
const artistClass = 'inline-flex min-h-9 min-w-0 items-center gap-1.5 rounded-chip bg-muted px-2 py-1 text-sm font-medium'
const linkClass = `${artistClass} hover:bg-accent`
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A longer lineup (up to 200) shows this many names, headliners first, until the reader asks for all of them. */
export const LINEUP_PREVIEW = 12

/**
 * The lineup by billing, in the order members set (Phase 6). A linked entry opens its artist page; an unresolved entry
 * keeps the V1 behaviour (its Spotify page when it has a genuine Spotify artist URL, otherwise plain text), so nothing
 * links to a page that does not exist. Artwork renders only from the trusted hosts.
 */
export function ShowLineup({ artists, note }: {
  artists: ShowArtist[]
  /** Optional muted text after a name, such as the days a festival act plays (FT-0167). */
  note?: (artist: ShowArtist) => string | null
}) {
  const [all, setAll] = useState(false)
  // One or two hidden names are not worth a button.
  const long = artists.length > LINEUP_PREVIEW + 2
  const billed = roles.flatMap(([position]) => artists.filter((artist) => artist.position === position))
  const shown = long && !all ? billed.slice(0, LINEUP_PREVIEW) : billed

  return (
    <div className="space-y-2">
    <dl className="space-y-2">
      {roles.map(([position, label]) => {
        const group = shown.filter((artist) => artist.position === position)
        if (!group.length) return null

        return (
          <div key={position} className="grid grid-cols-[5rem_minmax(0,1fr)] items-start gap-2">
            <dt className="pt-2.5 text-[0.6875rem] font-label leading-body tracking-label text-muted-foreground uppercase">{label}</dt>
            <dd className="flex flex-wrap gap-1.5">
              {group.map((artist, index) => {
                const content = (
                  <>
                    {artist.image_url && isTrustedArtworkUrl(artist.image_url) ? (
                      <Image src={artist.image_url} alt="" width={18} height={18} className="size-[18px] shrink-0 rounded-full object-cover" />
                    ) : (
                      <Music aria-hidden="true" className="size-[18px] shrink-0 text-muted-foreground" />
                    )}
                    <span className="min-w-0 [overflow-wrap:anywhere]">{artist.artist}</span>
                    {note?.(artist) && <span className="shrink-0 text-xs font-normal text-muted-foreground">{note(artist)}</span>}
                  </>
                )
                const key = `${artist.artist_id || artist.spotify_id || artist.artist}-${index}`
                if (typeof artist.artist_id === 'string' && UUID.test(artist.artist_id)) {
                  return <Link key={key} href={artistPath({ id: artist.artist_id, slug: artist.artist_slug })} className={linkClass}>{content}</Link>
                }
                return isSpotifyArtistUrl(artist.spotify_url) ? (
                  <a key={key} href={artist.spotify_url} target="_blank" rel="noopener noreferrer" className={linkClass}>
                    {content}
                  </a>
                ) : (
                  <span key={key} className={artistClass}>{content}</span>
                )
              })}
            </dd>
          </div>
        )
      })}
    </dl>
    {long && (
      <Button type="button" variant="ghost" size="sm" className="-ms-3" aria-expanded={all} onClick={() => setAll(!all)}>
        {all ? 'Show fewer' : `Show all ${billed.length} artists`}
      </Button>
    )}
    </div>
  )
}

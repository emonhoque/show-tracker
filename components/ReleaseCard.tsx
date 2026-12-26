'use client'

import { useId, useState, type ReactNode } from 'react'
import Image from 'next/image'
import Link from '@/components/PressLink'
import { format, isThisYear, parseISO } from 'date-fns'
import { ChevronDown, Music } from 'lucide-react'
import { ActionButton } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { AppleMusicIcon } from '@/components/AppleMusicIcon'
import { PosterViewer } from '@/components/PosterViewer'
import { useOnceOpen } from '@/lib/hooks/use-once-open'
import { SpotifyIcon } from '@/components/SpotifyIcon'
import { useLinkServices } from '@/components/links/LinkServices'
import { preferredFirst } from '@/lib/link-services'
import { appleReleaseLinkMatches } from '@/lib/apple-music-release'
import { releaseCredits } from '@/lib/release-catalog'
import { artistPath, spotifyArtistPath } from '@/lib/entities'
import type { Release, ReleaseCredit } from '@/lib/types'

const NO_RECORDS = new Map<string, { id: string; slug: string | null }>()

/**
 * One release, one card however many artists it credits (MAINT-15 part D). Each credited name leads somewhere in the
 * application on its own: the artist's profile, else the Spotify artist view (DEC-272), else nowhere; on an artist's own
 * page (`currentArtistId`, or `currentSpotifyId` on the Spotify view) that artist's name is plain text. On those pages the
 * card can expand its tracklist (`showTracklist`), fetched from Spotify on demand through the server.
 * MAINT-21 (21G): a stored Apple Music link adds a second icon-only action beside Spotify. It is read from the release row
 * only (never a live Apple request), and a release without one shows exactly what it showed before: no placeholder, no
 * status. Apple Music is an optional extra and never blocks or changes anything else on the card.
 */
export function ReleaseCard({
  release,
  currentArtistId,
  currentSpotifyId,
  showTracklist = false,
  layout = 'row',
  note,
}: {
  release: Release
  currentArtistId?: string
  currentSpotifyId?: string
  showTracklist?: boolean
  layout?: 'row' | 'tile'
  /** A line of the page's own under the release's details (Home: the member's show that this artist plays). */
  note?: ReactNode
}) {
  const [coverOpen, setCoverOpen] = useState(false)
  const coverMounted = useOnceOpen(coverOpen)
  const { music } = useLinkServices().services
  // Credits come resolved from the server; without them, the stored credits still open the Spotify artist view.
  const credits = release.credits ?? releaseCredits(release, NO_RECORDS)
  const releaseType = release.release_type === 'ep' ? 'EP' : release.release_type
  // Shown only when the stored link, its kind and its identifier agree (the same rule the database enforces).
  const apple = appleReleaseLinkMatches(release.apple_music_url, release.apple_music_id, release.apple_music_kind) ? release.apple_music_url as string : null
  const imageSizes = layout === 'tile'
    ? '(min-width: 1240px) 220px, (min-width: 760px) 20vw, 46vw'
    : '(min-width: 1240px) 84px, (min-width: 760px) 80px, (max-width: 359px) 56px, 64px'

  return (
    <article className="release-card" data-layout={layout === 'tile' ? 'tile' : undefined}>
      <div className="release-art">
        {release.image_url ? (
          <>
            <button type="button" aria-label={`View ${release.name} artwork`} aria-haspopup="dialog" aria-expanded={coverOpen} onClick={() => setCoverOpen(true)}>
              <Image
                src={release.image_url}
                alt=""
                fill
                sizes={imageSizes}
                className="rounded-control object-cover"
              />
            </button>
            {coverMounted && <PosterViewer open={coverOpen} onOpenChange={setCoverOpen} src={release.image_url} title={release.name} kind="cover" />}
          </>
        ) : (
          <div className="release-art-missing" role="img" aria-label="Artwork unavailable">
            <Music aria-hidden="true" className="size-6" />
          </div>
        )}
      </div>

      <div className="release-body">
        <h3 className="release-title">{release.name}</h3>
        <p className="release-artist">
          {credits.length === 0
            ? 'Unknown artist'
            : credits.map((credit, index) => (
              <span key={`${index}-${credit.name}`}>
                {index > 0 && ', '}
                <CreditName
                  credit={credit}
                  current={Boolean((currentArtistId && credit.artistId === currentArtistId) || (currentSpotifyId && credit.spotifyId === currentSpotifyId))}
                />
              </span>
            ))}
        </p>
        <div className="release-meta">
          {releaseType && <Badge className="capitalize">{releaseType}</Badge>}
          <time dateTime={release.release_date}>{releaseDay(release.release_date)}</time>
          {release.total_tracks != null && (
            <span>{release.total_tracks} {release.total_tracks === 1 ? 'track' : 'tracks'}</span>
          )}
        </div>
        {note}
      </div>

      {(release.spotify_url || apple) && (
        <div className="release-actions">
          {preferredFirst(['spotify', 'apple_music'] as const, (id) => id === music).map((id) => (id === 'spotify' ? release.spotify_url && (
            <ActionButton key={id} asChild iconOnly className="music-icon-action music-spotify-action">
              <a href={release.spotify_url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${release.name} on Spotify`} title="Open on Spotify">
                <SpotifyIcon />
              </a>
            </ActionButton>
          ) : apple && (
            <ActionButton key={id} asChild iconOnly className="music-icon-action music-apple-action">
              <a href={apple} target="_blank" rel="noopener noreferrer" aria-label={`Open ${release.name} on Apple Music`} title="Open on Apple Music">
                <AppleMusicIcon />
              </a>
            </ActionButton>
          )))}
        </div>
      )}
      {showTracklist && <ReleaseTracklist release={release} />}
    </article>
  )
}

function CreditName({ credit, current }: { credit: ReleaseCredit; current: boolean }) {
  const href = current ? null
    : credit.artistId ? artistPath({ id: credit.artistId, slug: credit.slug })
      : credit.spotifyId ? spotifyArtistPath(credit.spotifyId) : null
  // Without prefetch: a long feed would otherwise request many artist pages that are never opened.
  return href ? <Link href={href} prefetch={false} className="release-artist-link">{credit.name}</Link> : <>{credit.name}</>
}

interface Track { id: string; name: string; number: number; disc: number; durationMs: number; spotifyUrl: string | null; artists: string[] }

/** "Dec 18", and "May 31, 2019" for a release of another year. */
const releaseDay = (value: string) => { const day = parseISO(value); return format(day, isThisYear(day) ? 'MMM d' : 'MMM d, yyyy') }

const duration = (ms: number) => {
  const seconds = Math.round(ms / 1000)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

/** Tracklist disclosure: verified Spotify data only; an unavailable list says so instead of guessing. */
function ReleaseTracklist({ release }: { release: Release }) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [state, setState] = useState<{ phase: 'idle' | 'loading' | 'error' } | { phase: 'ready'; tracks: Track[]; truncated: boolean }>({ phase: 'idle' })

  const toggle = async () => {
    const next = !open
    setOpen(next)
    if (!next || state.phase === 'ready' || state.phase === 'loading') return
    setState({ phase: 'loading' })
    try {
      const response = await fetch(`/api/releases/${release.id}/tracks`)
      if (!response.ok) throw new Error('unavailable')
      const body = await response.json()
      setState({ phase: 'ready', tracks: Array.isArray(body.tracks) ? body.tracks : [], truncated: Boolean(body.truncated) })
    } catch {
      setState({ phase: 'error' })
    }
  }

  const multiDisc = state.phase === 'ready' && new Set(state.tracks.map((track) => track.disc)).size > 1
  return (
    <div className="release-tracklist">
      <button type="button" className="release-tracklist-toggle" aria-expanded={open} aria-controls={id} onClick={() => void toggle()}>
        <ChevronDown aria-hidden="true" className="size-4" data-open={open ? '' : undefined} />
        {open ? 'Hide tracklist' : 'Show tracklist'}<span className="sr-only"> for {release.name}</span>
      </button>
      <div id={id} hidden={!open} aria-live="polite">
        {state.phase === 'loading' && <p className="release-tracklist-note">Loading tracklist…</p>}
        {state.phase === 'error' && <p className="release-tracklist-note">The tracklist is unavailable right now.</p>}
        {state.phase === 'ready' && state.tracks.length === 0 && <p className="release-tracklist-note">Spotify lists no tracks for this release.</p>}
        {state.phase === 'ready' && state.tracks.length > 0 && (
          <ol className="release-tracklist-list">
            {state.tracks.map((track) => (
              <li key={`${track.disc}-${track.number}-${track.id}`}>
                <span className="release-track-number">{multiDisc ? `${track.disc}.${track.number}` : track.number}</span>
                <span className="release-track-name">
                  {track.spotifyUrl
                    ? <a href={track.spotifyUrl} target="_blank" rel="noopener noreferrer">{track.name}</a>
                    : track.name}
                </span>
                <span className="release-track-time">{track.durationMs > 0 ? duration(track.durationMs) : ''}</span>
              </li>
            ))}
          </ol>
        )}
        {state.phase === 'ready' && state.truncated && <p className="release-tracklist-note">Showing the first {state.tracks.length} tracks.</p>}
      </div>
    </div>
  )
}

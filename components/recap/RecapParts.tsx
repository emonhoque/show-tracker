'use client'

// Shared building blocks of the Recap page (Phase 8): entity links that only point at pages that exist, artwork with a
// graceful fallback, and the compact highlight tile used by both the Personal and the Community highlight grids.
import { useState, type ReactNode } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { formatInTimeZone } from 'date-fns-tz'
import { History, type LucideIcon } from 'lucide-react'
import { SHOW_TIME_ZONE } from '@/lib/show-calendar'
import { artistPath, memberPath, venuePath } from '@/lib/entities'
import { showPath } from '@/lib/show-share'
import { MONTH_NAMES, type ArtistStat, type MemberRef, type MonthRef, type ShowRef, type VenueStat } from '@/lib/recap-stats'

export const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`
export const day = (iso: string, withYear = false) => formatInTimeZone(iso, SHOW_TIME_ZONE, withYear ? 'MMM d, yyyy' : 'MMM d')
export const calendarDay = (yyyyMmDd: string) => day(`${yyyyMmDd}T12:00:00Z`)
/** A calendar day with its year: dates across the whole history are ambiguous without one. */
export const datedDay = (yyyyMmDd: string) => day(`${yyyyMmDd}T12:00:00Z`, true)
export const monthName = ({ year, monthIndex }: MonthRef, short = false) =>
  `${short ? MONTH_NAMES[monthIndex].slice(0, 3) : MONTH_NAMES[monthIndex]} ${year}`

/** "tied with Name and 2 others" from the names that share the top spot (the shown entry excluded). */
export function tieNote(others: readonly string[]): string {
  if (others.length === 0) return ''
  if (others.length === 1) return `Tied with ${others[0]}`
  if (others.length === 2) return `Tied with ${others[0]} and ${others[1]}`
  return `Tied with ${others[0]} and ${plural(others.length - 1, 'other')}`
}

export function ShowLink({ show }: { show: ShowRef }) {
  return <Link href={showPath(show.id)} className="recap-link">{show.title}</Link>
}

export const artistLabel = (artist: Pick<ArtistStat, 'name' | 'disambiguation'>) =>
  artist.disambiguation ? `${artist.name} (${artist.disambiguation})` : artist.name

/** A confirmed identity links to its page; an unresolved billed name is plain text. */
export function ArtistName({ artist }: { artist: ArtistStat }) {
  return artist.artistId
    ? <Link href={artistPath(artist.artistId)} className="recap-link">{artistLabel(artist)}</Link>
    : <span>{artistLabel(artist)}</span>
}

export function VenueName({ venue }: { venue: VenueStat }) {
  return venue.venueId
    ? <Link href={venuePath(venue.venueId)} className="recap-link">{venue.name}</Link>
    : <span>{venue.name}</span>
}

/** Compact marker for imported history not yet claimed by an account (explained once beside the leaderboard). */
export function ImportedMark() {
  return (
    <span className="recap-imported" title="Imported history, not yet claimed by an account">
      <History aria-hidden="true" />
      <span className="sr-only">imported history</span>
    </span>
  )
}

/** A claimed member links to their page; imported history is never linked. */
export function MemberName({ member }: { member: MemberRef }) {
  if (member.userId) return <Link href={memberPath({ userId: member.userId, username: member.username })} className="recap-link">{member.displayName}</Link>
  return <span className="recap-member-plain">{member.displayName}{member.historical && <ImportedMark />}</span>
}

/**
 * Artwork thumbnail: a missing or failing image (removed upstream, blocked) shows the fallback instead. Decorative.
 * `eager`: the image is above the fold (the hero's lead tile).
 */
export function Thumb({ src, size, fallback, eager = false }: { src: string | null; size: number; fallback: ReactNode; eager?: boolean }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  if (!src || failedSrc === src) return <>{fallback}</>
  return <Image src={src} alt="" width={size} height={size} loading={eager ? 'eager' : undefined} onError={() => setFailedSrc(src)} />
}

/** One highlight: an icon or artwork, a short label, a prominent value and a supporting line. */
export function Highlight({ icon: Icon, art, label, children, note }: {
  icon: LucideIcon
  art?: { src: string | null; round?: boolean }
  label: string
  children: ReactNode
  note?: ReactNode
}) {
  return (
    <li className="recap-tile">
      <span className={`recap-tile-icon${art?.round ? ' recap-tile-icon-round' : ''}`} aria-hidden="true">
        {art ? <Thumb key={art.src} src={art.src} size={44} fallback={<Icon />} /> : <Icon />}
      </span>
      <span className="recap-tile-body">
        <span className="recap-tile-label">{label}</span>
        <span className="recap-tile-value">{children}</span>
        {note && <span className="recap-tile-note">{note}</span>}
      </span>
    </li>
  )
}

/** V2.1.6 editorial Highlights (Personal tab): a lead entry with its artwork, one dated moment, one plain fact. */
export function Lead({ label, art, fallback, children, note }: {
  label: string
  art: { src: string | null; round?: boolean }
  fallback: ReactNode
  children: ReactNode
  note?: ReactNode
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const photo = art.src && failedSrc !== art.src ? art.src : null
  return (
    <div className="recap-lead">
      {photo ? (
        <span className={`recap-lead-art${art.round ? ' recap-lead-art-round' : ''}`} aria-hidden="true">
          <Image src={photo} alt="" width={96} height={96} onError={() => setFailedSrc(photo)} />
        </span>
      ) : null}
      <div className="recap-lead-body">
        <p className="recap-lead-label">{!photo && <span className="recap-lead-glyph" aria-hidden="true">{fallback}</span>}{label}</p>
        <p className="recap-lead-value">{children}</p>
        {note && <p className="recap-lead-note">{note}</p>}
      </div>
    </div>
  )
}

export function Moment({ label, date, children }: { label: string; date: string; children: ReactNode }) {
  return (
    <div className="recap-moment">
      <p className="recap-moment-label">{label}<span aria-hidden="true"> · </span><span className="recap-moment-date">{date}</span></p>
      <p className="recap-moment-value">{children}</p>
    </div>
  )
}

export function Fact({ label, note, children }: { label: string; note?: ReactNode; children: ReactNode }) {
  return (
    <div className="recap-fact">
      <dt>{label}</dt>
      <dd>{children}{note && <span className="recap-fact-note">{note}</span>}</dd>
    </div>
  )
}

export function HighlightGrid({ label, children }: { label: string; children: ReactNode }) {
  return <ul className="recap-tiles" aria-label={label}>{children}</ul>
}

/** A section heading inside a tab: title, optional supporting line and a trailing action. */
export function SectionHead({ id, title, note, action }: { id: string; title: string; note?: ReactNode; action?: ReactNode }) {
  return (
    <div className="recap-head">
      <div className="recap-head-text">
        <h3 id={id} className="recap-head-title">{title}</h3>
        {note && <p className="recap-head-note">{note}</p>}
      </div>
      {action}
    </div>
  )
}

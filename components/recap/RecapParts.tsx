'use client'

// Shared building blocks of the Recap page (Phase 8): entity links that only point at pages that exist, artwork with a
// graceful fallback, names in a sentence, and the section heading.
import { Fragment, useState, type ReactNode } from 'react'
import Image from 'next/image'
import Link from '@/components/PressLink'
import { formatInTimeZone } from 'date-fns-tz'
import { History, RefreshCw } from 'lucide-react'
import { SHOW_TIME_ZONE, zoneOfShow } from '@/lib/show-calendar'
import { artistPath, memberPath, venuePath } from '@/lib/entities'
import { showPath } from '@/lib/show-share'
import { Button } from '@/components/ui/button'
import { MONTH_NAMES, type ArtistStat, type MemberRef, type MonthRef, type ShowRef, type VenueStat } from '@/lib/recap-stats'

export type Load<T> = { state: 'loading' } | { state: 'error' } | { state: 'ready'; data: T }

export const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`
const written = (iso: string, zone: string, withYear: boolean) => formatInTimeZone(iso, zone, withYear ? 'MMM d, yyyy' : 'MMM d')
/** The date of a show, at its venue. */
export const showDate = (show: Pick<ShowRef, 'dateTime' | 'zone'>, withYear = false) => written(show.dateTime, zoneOfShow(show.zone), withYear)
export const calendarDay = (yyyyMmDd: string) => written(`${yyyyMmDd}T12:00:00Z`, SHOW_TIME_ZONE, false)
/** A calendar day with its year: dates across the whole history are ambiguous without one. */
export const datedDay = (yyyyMmDd: string) => written(`${yyyyMmDd}T12:00:00Z`, SHOW_TIME_ZONE, true)
export const monthName = ({ year, monthIndex }: MonthRef, short = false) =>
  `${short ? MONTH_NAMES[monthIndex].slice(0, 3) : MONTH_NAMES[monthIndex]} ${year}`

/** "A", "A and B", "A, B and C". */
export const listNames = (names: readonly string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)

/** Up to three names in a sentence; of more, the first two and how many others. */
export function NameList({ names }: { names: readonly ReactNode[] }) {
  const shown = names.length > 3 ? names.slice(0, 2) : names
  const parts = names.length > 3 ? [...shown, `${names.length - 2} more`] : shown
  return <>{parts.map((name, index) => <Fragment key={index}>{index > 0 && (index === parts.length - 1 ? ' and ' : ', ')}{name}</Fragment>)}</>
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

export function InlineError({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <div className="recap-inline-error" role="alert">
      <span>Your {what} could not be loaded.</span>
      <Button variant="outline" size="sm" onClick={onRetry}><RefreshCw aria-hidden="true" />Try again</Button>
    </div>
  )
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

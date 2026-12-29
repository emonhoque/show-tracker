'use client'

import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import Link from '@/components/PressLink'
import { ProfilePoster } from '@/components/member/ProfilePoster'
import { Avatar } from '@/components/ui/avatar'
import { ActionButton } from '@/components/ui/button'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import type { MemberProfileData, WallPage, WallShow } from '@/lib/member-profile-read'
import { wallPageSize } from '@/lib/member-wall'
import { showPath } from '@/lib/show-share'
import { formatUserTime } from '@/lib/time'

/** A year, or every show both attended. */
export type WallChoice = number | 'together'
/** What the wall held when the page was left, put back on return without reading it again. */
export interface WallMemory { choice: WallChoice; page: WallPage }

interface Props {
  member: MemberProfileData['profile']
  viewer: MemberProfileData['viewer']
  years: MemberProfileData['wall']['years']
  first: WallPage & { year: number }
  together: number
  ref: Ref<{ memory: () => WallMemory; restore: (memory: WallMemory) => void }>
}

/**
 * The shows a member has been to, as their posters with title and date: one year at a time, newest first, in one grid of equal tiles,
 * with both photos on the ones the viewer was at too. Each year is read when it is first opened and kept while the page is open.
 */
export function PosterWall({ member, viewer, years, first, together, ref }: Props) {
  const [pages, setPages] = useState<Partial<Record<WallChoice, WallPage>>>({ [first.year]: first })
  const [choice, setChoice] = useState<WallChoice>(first.year)
  /** The choice on screen: the last one that has loaded, so nothing jumps while the next is read. */
  const [shown, setShown] = useState<WallChoice>(first.year)
  const [state, setState] = useState<'ready' | 'loading' | 'failed'>('ready')
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])

  const page = pages[shown] ?? first
  useImperativeHandle(ref, () => ({
    memory: () => ({ choice: shown, page }),
    restore: (memory) => {
      setPages((current) => ({ ...current, [memory.choice]: memory.page }))
      setChoice(memory.choice)
      setShown(memory.choice)
    },
  }), [shown, page])

  const load = useCallback(async (next: WallChoice, held: WallPage | undefined) => {
    request.current?.abort()
    const abort = new AbortController()
    request.current = abort
    setState('loading')
    try {
      const query = new URLSearchParams({ ...(next === 'together' ? { with: 'me' } : { year: String(next) }), offset: String(held?.next ?? 0) })
      const response = await fetch(`/api/members/${member.id}/shows?${query}`, { signal: abort.signal })
      if (!response.ok) throw new Error('shows')
      const more = await response.json() as WallPage
      const known = new Set(held?.shows.map((show) => show.id))
      setPages((current) => ({ ...current, [next]: { ...more, shows: [...(held?.shows ?? []), ...more.shows.filter((show) => !known.has(show.id))] } }))
      setShown(next)
      setState('ready')
    } catch {
      if (!abort.signal.aborted) setState('failed')
    }
  }, [member.id])

  const section = useRef<HTMLElement>(null)
  const choose = (next: WallChoice) => {
    setChoice(next)
    if (pages[next]?.shows.length) {
      request.current?.abort()
      setShown(next)
      setState('ready')
    } else void load(next, undefined)
  }

  // Every choice offered has shows, so an empty answer is a failure to read them, never an empty wall.
  const failed = state === 'failed' || (state === 'ready' && page.shows.length === 0)
  const name = shown === 'together' ? 'Shows together' : String(shown)
  const waiting = page.next === null ? 0 : page.total - page.shows.length
  // Another year that could not be read: its message stands above, and the chip goes back to the year whose posters are still there.
  const otherFailed = failed && choice !== shown
  const marked = otherFailed ? shown : choice
  const tryAgain = () => {
    void load(choice, pages[choice]?.shows.length ? pages[choice] : undefined)
    // The button goes with its message, so the keyboard moves to the year that is loading.
    requestAnimationFrame(() => section.current?.querySelector<HTMLElement>('.member-years [aria-pressed="true"]')?.focus({ preventScroll: true }))
  }
  const failure = (
    <div className="member-wall-failed" role="alert">
      <p>{choice === 'together' ? 'Shows together' : choice} could not be loaded.</p>
      <ActionButton type="button" onClick={tryAgain}>Try again</ActionButton>
    </div>
  )
  return (
    <section ref={section} className="member-section" aria-labelledby="member-wall">
      <div className="member-section-head">
        <h2 id="member-wall">Past shows</h2>
      </div>
      {(years.length > 1 || (viewer && together > 0 && together < first.total)) && (
        <ChipGroup label="Year" scroll className="member-years">
          {viewer && together > 0 && (
            <FilterChip selected={marked === 'together'} count={together} onClick={() => choose('together')}
              icon={<Both member={member} viewer={viewer} />}>With you</FilterChip>
          )}
          {years.map(({ year, shows }) => (
            <FilterChip key={year} selected={marked === year} count={shows} className="tabular-nums" onClick={() => choose(year)}>{year}</FilterChip>
          ))}
        </ChipGroup>
      )}
      <p className="sr-only" role="status">
        {state === 'loading' ? 'Loading shows' : failed ? '' : `${name}: ${page.shows.length} of ${page.total} shows`}
      </p>
      {otherFailed && failure}
      <ul className="member-wall" aria-label={name} aria-busy={state === 'loading'} data-stale={state === 'loading' && choice !== shown ? '' : undefined}>
        {page.shows.map((show) => <Tile key={show.id} show={show} member={member} viewer={viewer} />)}
      </ul>
      {failed ? !otherFailed && failure : waiting > 0 && (
        <ActionButton type="button" className="member-wall-more" loading={state === 'loading'} onClick={() => void load(shown, page)}>
          Show {wallPageSize(waiting)} more
        </ActionButton>
      )}
    </section>
  )
}

/** The two of them, on a night both were at. */
export const Both = ({ member, viewer, size = 20 }: { member: Props['member']; viewer: NonNullable<Props['viewer']>; size?: number }) => (
  <span className="member-both" aria-hidden="true">
    <Avatar name={viewer.displayName} url={viewer.avatarUrl} size={size} className="text-[0.5rem]" />
    <Avatar name={member.displayName} url={member.avatarUrl} size={size} className="text-[0.5rem]" />
  </span>
)

function Tile({ show, member, viewer }: { show: WallShow; member: Props['member']; viewer: Props['viewer'] }) {
  const date = formatUserTime(show.date_time, '', show.venue_time_zone)
  const both = show.together && viewer
  return (
    <li data-together={both ? '' : undefined}>
      <Link href={showPath(show)} prefetch={false} aria-label={`${show.title}, ${date}, ${show.venue}${both ? '. You were there too' : ''}`}>
        <span className="member-wall-art">
          <ProfilePoster show={show} sizes="(max-width: 639px) 33vw, (max-width: 999px) 25vw, 160px" />
          {both && <Both member={member} viewer={viewer} size={24} />}
        </span>
        <span className="member-wall-text" aria-hidden="true">
          <span className="member-title">{show.title}</span>
          <span>{date}</span>
        </span>
      </Link>
    </li>
  )
}

'use client'

import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import Link from 'next/link'
import { ProfilePoster } from '@/components/member/ProfilePoster'
import { Avatar } from '@/components/ui/avatar'
import { ActionButton } from '@/components/ui/button'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import type { MemberProfileData, WallPage, WallShow } from '@/lib/member-profile-read'
import { WALL_PAGE, wallPageSize } from '@/lib/member-wall'
import { showPath } from '@/lib/show-share'
import { formatUserTime } from '@/lib/time'

/** A year, or every show both attended. */
export type WallChoice = number | 'together'
/** What the wall held when the page was left, put back on return without reading it again. */
export interface WallMemory { choice: WallChoice; page: WallPage; titles: boolean }

/** Under this many shows the posters are all large: a mosaic of a few would be mostly gaps. */
const FEW = 8

/**
 * Which posters of the mosaic are large, the same on every wall. Where some of the first page were attended together and some not, the
 * shared ones. Otherwise (the viewer's own wall, nothing shared, all shared) two in every ten by place, on alternate sides: it says
 * nothing about a show. Decided by the first page and the place alone, so no poster changes size when more are loaded.
 */
function largeOnes(shows: WallPage['shows']) {
  const start = shows.slice(0, WALL_PAGE)
  const bySharing = start.some((show) => show.together) && start.some((show) => !show.together)
  return (index: number) => (bySharing ? shows[index].together : index % 10 === 0 || index % 10 === 7)
}

interface Props {
  member: MemberProfileData['profile']
  viewer: MemberProfileData['viewer']
  years: MemberProfileData['wall']['years']
  first: WallPage & { year: number }
  together: number
  ref: Ref<{ memory: () => WallMemory; restore: (memory: WallMemory) => void }>
}

/**
 * The shows a member has been to, as their posters: one year at a time, newest first, with the ones the viewer was at too drawn large
 * with both photos. Each year is read when it is first opened and kept while the page is open.
 */
export function PosterWall({ member, viewer, years, first, together, ref }: Props) {
  const [pages, setPages] = useState<Partial<Record<WallChoice, WallPage>>>({ [first.year]: first })
  const [choice, setChoice] = useState<WallChoice>(first.year)
  /** The choice on screen: the last one that has loaded, so nothing jumps while the next is read. */
  const [shown, setShown] = useState<WallChoice>(first.year)
  const [state, setState] = useState<'ready' | 'loading' | 'failed'>('ready')
  const [titles, setTitles] = useState(false)
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])

  const page = pages[shown] ?? first
  useImperativeHandle(ref, () => ({
    memory: () => ({ choice: shown, page, titles }),
    restore: (memory) => {
      setPages((current) => ({ ...current, [memory.choice]: memory.page }))
      setChoice(memory.choice)
      setShown(memory.choice)
      setTitles(memory.titles)
    },
  }), [shown, page, titles])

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

  const choose = (next: WallChoice) => {
    setChoice(next)
    if (pages[next]?.shows.length) {
      request.current?.abort()
      setShown(next)
      setState('ready')
    } else void load(next, undefined)
  }

  const large = largeOnes(page.shows)
  // Every choice offered has shows, so an empty answer is a failure to read them, never an empty wall.
  const failed = state === 'failed' || (state === 'ready' && page.shows.length === 0)
  const name = shown === 'together' ? 'Shows together' : String(shown)
  const waiting = page.next === null ? 0 : page.total - page.shows.length
  return (
    <section className="member-section" aria-labelledby="member-wall">
      <div className="member-section-head">
        <h2 id="member-wall">Past shows</h2>
        <FilterChip selected={titles} onClick={() => setTitles(!titles)}>Titles</FilterChip>
      </div>
      {(years.length > 1 || (viewer && together > 0 && together < first.total)) && (
        <ChipGroup label="Year" scroll className="member-years">
          {viewer && together > 0 && (
            <FilterChip selected={choice === 'together'} count={together} onClick={() => choose('together')}
              icon={<Both member={member} viewer={viewer} />}>With you</FilterChip>
          )}
          {years.map(({ year, shows }) => (
            <FilterChip key={year} selected={choice === year} count={shows} className="tabular-nums" onClick={() => choose(year)}>{year}</FilterChip>
          ))}
        </ChipGroup>
      )}
      <p className="sr-only" role="status">
        {state === 'loading' ? 'Loading shows' : failed ? '' : `${name}: ${page.shows.length} of ${page.total} shows`}
      </p>
      <ul className="member-wall" aria-label={name} aria-busy={state === 'loading'} data-few={page.total < FEW ? '' : undefined} data-titles={titles ? '' : undefined}>
        {page.shows.map((show, index) => <Tile key={show.id} show={show} large={large(index)} member={member} viewer={viewer} />)}
      </ul>
      {failed ? (
        <div className="member-wall-failed" role="alert">
          <p>{choice === 'together' ? 'Shows together' : choice} could not be loaded.</p>
          <ActionButton type="button" onClick={() => void load(choice, pages[choice]?.shows.length ? pages[choice] : undefined)}>Try again</ActionButton>
        </div>
      ) : waiting > 0 && (
        <ActionButton type="button" className="member-wall-more" loading={state === 'loading'} onClick={() => void load(shown, page)}>
          Show {wallPageSize(waiting)} more
        </ActionButton>
      )}
    </section>
  )
}

const Both = ({ member, viewer, size = 20 }: { member: Props['member']; viewer: NonNullable<Props['viewer']>; size?: number }) => (
  <span className="member-both" aria-hidden="true">
    <Avatar name={viewer.displayName} url={viewer.avatarUrl} size={size} className="text-[0.5rem]" />
    <Avatar name={member.displayName} url={member.avatarUrl} size={size} className="text-[0.5rem]" />
  </span>
)

function Tile({ show, large, member, viewer }: { show: WallShow; large: boolean; member: Props['member']; viewer: Props['viewer'] }) {
  const date = formatUserTime(show.date_time, '')
  const both = show.together && viewer
  return (
    <li data-together={both ? '' : undefined} data-large={large ? '' : undefined}>
      <Link href={showPath(show)} prefetch={false} aria-label={`${show.title}, ${date}, ${show.venue}${both ? '. You were there too' : ''}`}>
        <span className="member-wall-art">
          <ProfilePoster show={show} sizes={large ? '(max-width: 759px) 50vw, 256px' : '(max-width: 759px) 25vw, 128px'} />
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

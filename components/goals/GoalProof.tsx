'use client'

import type { CSSProperties, ReactNode } from 'react'
import { CalendarDays, Check } from 'lucide-react'
import { ArtistPicture } from '@/components/artists/ArtistPicture'
import { ProfilePoster } from '@/components/member/ProfilePoster'
import type { GoalPageGoal, PageArtist, PagePiece, PageShow } from '@/lib/goal-page'
import { fullDay, nearDay } from '@/lib/goal-words'
import { goalTitle } from '@/lib/goals'

export interface GoalPictures { shows: Record<string, PageShow>; artists: Record<string, PageArtist>; now: Date }

/** A target up to this many is drawn in full, one picture for each; a larger one shows the latest. */
const POSTERS = 18, FACES = 24
const LATEST_POSTERS = 9, LATEST_FACES = 14, LATEST_PLACES = 8
/** Up to this many are drawn larger, and artists with their names. */
const FEW = 6
/** The bands of a portrait can be told apart up to here. */
const BANDS = 12

const PEOPLE = new Set(['unique_artists', 'new_artists', 'bucket_list'])
const PLACES = new Set(['cities', 'new_venues'])

/**
 * What a goal has counted, drawn as the thing it counts (FT-0201): nights as posters, artists as faces, cities and venues as their names,
 * and one artist as a portrait that fills in by a band for every time. What the member's own plans would add stands dimmed and outlined
 * after it, and what is still open is dashed. The figure beside it says the number, so all of this is decoration on one button that
 * opens the list of what counted.
 */
export function GoalProof({ goal, pictures, onOpen }: { goal: GoalPageGoal; pictures: GoalPictures; onOpen: () => void }) {
  const { counted, ahead, target, current, kind } = goal
  const portrait = kind === 'artist'
  // Before a goal starts, and with nothing planned, there is nothing to draw but the artist it is about.
  if (counted.length + ahead.length === 0 && goal.state !== 'active' && !portrait) return null
  const open = goal.state === 'active' ? target - current - ahead.length : 0
  const button = (children: ReactNode) => (
    <button type="button" className="goal-proof" aria-label={`${goalTitle(goal, goal.artist_name)}: ${Math.min(current, target)} of ${target}. See what counted`} onClick={onOpen}>{children}</button>
  )
  if (portrait) return <Portrait goal={goal} pictures={pictures} button={button} />
  if (PLACES.has(kind)) {
    const gaps = Math.min(open, 3), shown = counted.slice(-LATEST_PLACES)
    return button(<>
      <span className="goal-places">
        {shown.map((piece) => <span key={piece.show + piece.place}>{piece.place}</span>)}
        {ahead.slice(0, LATEST_PLACES).map((piece) => <span key={piece.show + piece.place} data-ahead="">{piece.place}</span>)}
        {Array.from({ length: gaps }, (_, index) => <span key={index} data-open="" />)}
        {open > gaps && <small>and {(open - gaps).toLocaleString('en-US')} more</small>}
      </span>
      <Latest shown={shown.length} of={current} />
    </>)
  }
  const people = PEOPLE.has(kind), few = target <= FEW, large = target > (people ? FACES : POSTERS)
  const shown = large ? counted.slice(people ? -LATEST_FACES : -LATEST_POSTERS) : counted
  const picture = (piece: PagePiece) => (people ? <Face piece={piece} pictures={pictures} small={!few} /> : <ProfilePoster show={pictures.shows[piece.show]} sizes="80px" />)
  const named = people && few
  return button(<>
    <span className={people ? 'goal-faces' : 'goal-posters'} data-few={few ? '' : undefined}>
      {shown.map((piece) => <span key={piece.show + (piece.artist ?? '')}>{picture(piece)}{named && <small>{pictures.artists[piece.artist!]?.name}</small>}</span>)}
      {ahead.slice(0, large ? 3 : target).map((piece) => (
        <span key={piece.show + (piece.artist ?? '')} data-ahead="">{picture(piece)}{named && <small>{nearDay(pictures.shows[piece.show], pictures.now)}</small>}</span>
      ))}
      {!large && Array.from({ length: open }, (_, index) => <span key={index} data-open="" />)}
    </span>
    <Latest shown={shown.length} of={current} />
  </>)
}

const Latest = ({ shown, of }: { shown: number; of: number }) => (of > shown ? <small className="goal-latest">The latest {shown} of {of.toLocaleString('en-US')}</small> : null)

export function Face({ piece, pictures, small }: { piece: PagePiece; pictures: GoalPictures; small?: boolean }) {
  const artist = pictures.artists[piece.artist!]
  return <ArtistPicture id={artist?.id} name={artist?.name ?? 'Unknown artist'} src={artist?.image_url} small={small} className={small ? undefined : 'goal-face'} />
}

/** One artist: their portrait in as many bands as the goal has times, and the dates beside it. */
function Portrait({ goal, pictures, button }: { goal: GoalPageGoal; pictures: GoalPictures; button: (children: ReactNode) => ReactNode }) {
  const { counted, ahead, target, current } = goal
  const part = (n: number) => Math.min(100, (100 * n) / target)
  const picture = <ArtistPicture id={goal.artist_id} name={goal.artist_name ?? 'Artist'} src={goal.artist_image} />
  const clip = (to: number) => ({ clipPath: `inset(0 ${100 - to}% 0 0)` })
  const long = target > 4
  return (
    <div className="goal-portrait">
      {button(
        <span className="goal-bands">
          <span data-band="open">{picture}</span>
          {ahead.length > 0 && <span data-band="ahead" style={clip(part(current + ahead.length))}>{picture}</span>}
          {current > 0 && <span data-band="counted" style={clip(part(current))}>{picture}</span>}
          {target > 1 && target <= BANDS && <span data-band="cuts" style={{ '--bands': target } as CSSProperties} />}
        </span>,
      )}
      <ul>
        {counted.slice(long ? -2 : -3).map((piece) => <Night key={piece.show} show={pictures.shows[piece.show]} />)}
        {ahead.slice(0, long ? 1 : 2).map((piece) => <Night key={piece.show} show={pictures.shows[piece.show]} ahead />)}
        {counted.length + ahead.length === 0 && <li>No nights yet</li>}
      </ul>
    </div>
  )
}

function Night({ show, ahead }: { show: PageShow; ahead?: boolean }) {
  return (
    <li data-ahead={ahead ? '' : undefined}>
      {ahead ? <CalendarDays aria-hidden="true" /> : <Check aria-hidden="true" />}
      <span>{fullDay(show)}<small>{show.venue}</small></span>
    </li>
  )
}

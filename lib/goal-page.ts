// The Goals page (FT-0201): each goal with what it counted, drawn as the thing it counts, and what the member's own plans would add.
// Pure. The counting is lib/goals.ts and nothing else: a goal's number is the length of what is listed here. A plan is a show the member
// already said Going to; it is never counted, and nothing here is a prediction.
import { GOAL_TEMPLATES, goalPieces, inListing, periodState, yearPeriod, type AttendedFact, type GoalContext, type GoalPiece, type GoalRow, type GoalView } from '@/lib/goals'
import { showDay, appYear, appDay } from '@/lib/show-calendar'

/** At most this many of the latest counted things travel to the page; the number beside them is always the full one. */
export const PIECES_SENT = 60

export interface PageShow { id: string; title: string; slug: string | null; date_time: string; day: string; venue: string; city: string; time_zone: string | null; poster_url: string | null }
export interface PageArtist { id: string | null; name: string; image_url: string | null }
/** A counted thing: its show, and the artist (a key of `artists`) or the place it was counted as. */
export interface PagePiece { show: string; artist?: string; place?: string }
/** An upcoming show of a goal's artist that the member has not said Going to. */
export interface GoalChance { id: string; slug: string | null; date_time: string; venue: string; time_zone: string | null; maybe: boolean }

export interface GoalPageGoal extends GoalView {
  artist_image: string | null
  /** What counted, oldest first: the latest PIECES_SENT. */
  counted: PagePiece[]
  /** What the shows ahead that the member is going to would add, up to the target. */
  ahead: PagePiece[]
  /** What made the number reach the target. */
  finish: PagePiece | null
  /** An artist goal with nothing planned: the artist's next show the member could go to. */
  chance: GoalChance | null
  /** An artist goal whose artist is on the member's bucket list, still to see. */
  listed: boolean
}
/** Where a template would start for a member without goals. */
export interface TemplateStart { count: number; latest: PagePiece[] }
export interface GoalPage { goals: GoalPageGoal[]; starts: TemplateStart[] | null; shows: Record<string, PageShow>; artists: Record<string, PageArtist> }

export function buildGoalPage({ goals, context, ahead, chances, now }: {
  goals: readonly GoalRow[]
  context: GoalContext
  /** The shows ahead that the member is going to, as facts. */
  ahead: readonly AttendedFact[]
  /** By artist id, soonest first. */
  chances: ReadonlyMap<string, readonly GoalChance[]>
  now: Date
}): GoalPage {
  const today = appDay(now)
  const shows: Record<string, PageShow> = {}
  const artists: Record<string, PageArtist> = {}
  const send = (goal: Pick<GoalRow, 'kind'>, { fact, key }: GoalPiece): PagePiece => {
    shows[fact.id] ??= {
      id: fact.id, title: fact.show?.title || 'Untitled show', slug: fact.show?.slug ?? null, date_time: fact.startsAt, day: fact.day,
      venue: fact.show?.venue?.trim() || fact.place?.venueName || '', city: fact.show?.city?.trim() || '', time_zone: fact.show?.time_zone ?? null, poster_url: fact.show?.poster_url ?? null,
    }
    if (goal.kind === 'cities') return { show: fact.id, place: fact.place?.city || fact.show?.city?.trim() || 'Unknown city' }
    if (goal.kind === 'new_venues') return { show: fact.id, place: fact.place?.venueName || fact.show?.venue?.trim() || 'Unknown venue' }
    if (goal.kind !== 'unique_artists' && goal.kind !== 'new_artists' && goal.kind !== 'bucket_list') return { show: fact.id }
    // A bucket list goal counts artist identities; the other two count the artist's own key.
    const person = fact.people?.find((item) => (goal.kind === 'bucket_list' ? item.artistId : item.key) === key)
    const id = person?.key ?? key!
    artists[id] ??= { id: person?.artistId ?? null, name: person?.name ?? 'Unknown artist', image_url: null }
    return { show: fact.id, artist: id }
  }

  const views = goals.map((goal): GoalPageGoal => {
    const pieces = goalPieces(goal, context)
    const state = periodState(goal, today)
    const reached = pieces.length >= goal.target
    // The past comes before the plans, so what counted already is the start of this list and the rest is what the plans add.
    const plans = reached || state === 'ended' ? [] : goalPieces(goal, { ...context, facts: [...context.facts, ...ahead] }).slice(pieces.length, goal.target)
    const windows = goal.artist_id ? context.bucketList.get(goal.artist_id)?.filter((window) => window.until === null) : undefined
    return {
      ...goal, artist_name: null, artist_image: null, current: pieces.length, reached, state,
      counted: pieces.slice(-PIECES_SENT).map((piece) => send(goal, piece)),
      ahead: plans.map((piece) => send(goal, piece)),
      finish: reached ? send(goal, pieces[goal.target - 1]) : null,
      chance: goal.kind === 'artist' && !reached && state !== 'ended' && plans.length === 0
        ? chances.get(goal.artist_id!)?.find((show) => inGoalPeriod(goal, show.date_time, show.time_zone)) ?? null : null,
      listed: Boolean(windows?.length) && !context.facts.some((fact) => fact.artistIds.includes(goal.artist_id!) && inListing(windows, fact.startsAt)),
    }
  })
  const starts = goals.length > 0 ? null : GOAL_TEMPLATES.map((template): TemplateStart => {
    if (template.kind === 'artist') return { count: 0, latest: [] }
    const pieces = goalPieces({ ...template, artist_id: null, ...yearPeriod(appYear(now)) }, context)
    return { count: pieces.length, latest: pieces.slice(-3).map((piece) => send(template, piece)) }
  })
  return { goals: views, starts, shows, artists }
}

const inGoalPeriod = (goal: GoalRow, startsAt: string, zone: string | null | undefined) => {
  const day = showDay(startsAt, zone)
  return (goal.period_start === null || day >= goal.period_start) && (goal.period_end === null || day <= goal.period_end)
}

// A dream festival (FT-0395): a lineup the member invents, and the poster drawn from it. It is a document of its own. Nothing here is a show, an artist
// in Show Tracker or an attendance, so no statistic, badge, goal or recommendation can ever count it.

/** The edition of the drawings, as for the stubs (STUB_FORMAT): a festival that is not touched keeps the poster it was given. */
export const FESTIVAL_FORMAT = 1
export const FESTIVAL_LIMITS = { name: 40, artist: 60, acts: 120 } as const

/** Headliner, middle of the bill, undercard. */
export type Tier = 0 | 1 | 2
export const TIERS = ['Headliners', 'Middle', 'Undercard'] as const
export type DayCount = 1 | 2 | 3 | 4
const DAYS: Record<DayCount, readonly string[]> = { 1: [''], 2: ['Saturday', 'Sunday'], 3: ['Friday', 'Saturday', 'Sunday'], 4: ['Thursday', 'Friday', 'Saturday', 'Sunday'] }
export const daysOf = ({ days }: Pick<FestivalDocument, 'days'>) => DAYS[days]

export interface Act {
  /** Its number on this bill, from 1 to the limit. Everything is done to a number and never to a name: one artist may be on the bill as often as the member likes. */
  id: number
  name: string
  tier: Tier
  /** Its day, from 0. Kept while the bill is not split, so that splitting it again gives the same days. */
  day: number
  /** The artist in Show Tracker and at Spotify, where the member chose one that was found. A name alone is as good. */
  artist?: string
  spotify?: string
}
export type Found = Pick<Act, 'name' | 'artist' | 'spotify'>

export const POSTER_DESIGNS = ['dusk', 'lights', 'meadow', 'tide', 'print', 'midnight'] as const
export type PosterDesign = (typeof POSTER_DESIGNS)[number]
export const POSTER_COLORS = 3

export interface FestivalDocument {
  format: typeof FESTIVAL_FORMAT
  name: string
  design: PosterDesign
  color: number
  /** Everybody by size, or everybody the same and by name. */
  order: 'billing' | 'az'
  days: DayCount
  /** In the member's order inside each tier. */
  acts: Act[]
}

export const newFestival = (): FestivalDocument => ({ format: FESTIVAL_FORMAT, name: '', design: 'dusk', color: 0, order: 'billing', days: 1, acts: [] })

export const actKey = (name: string) => name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-US')
export const byName = (a: Pick<Act, 'name'>, b: Pick<Act, 'name'>) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' })
const freeId = ({ acts }: FestivalDocument) => { const taken = new Set(acts.map(({ id }) => id)); let id = 1; while (taken.has(id)) id++; return id }
/** The acts of one day, or of the whole bill while it is not split. */
export const actsOn = ({ acts, days }: FestivalDocument, day: number) => (days === 1 ? acts : acts.filter((act) => act.day === day))

/** Adds an artist: as the headliner where the day has none, else at the end of the undercard. A full bill stays as it is. */
export function addAct(festival: FestivalDocument, found: Found, day: number): FestivalDocument {
  const name = found.name.trim().replace(/\s+/g, ' ').slice(0, FESTIVAL_LIMITS.artist)
  if (!name || festival.acts.length >= FESTIVAL_LIMITS.acts) return festival
  const tier: Tier = actsOn(festival, day).some((act) => act.tier === 0) ? 2 : 0
  return { ...festival, acts: [...festival.acts, { id: freeId(festival), name, tier, day, ...(found.artist && { artist: found.artist }), ...(found.spotify && { spotify: found.spotify }) }] }
}
export const removeAct = (festival: FestivalDocument, id: number): FestivalDocument => ({ ...festival, acts: festival.acts.filter((act) => act.id !== id) })
/** Takes a removal back: the same entry at the place it had, whatever has been changed on the bill since. */
export function returnAct(festival: FestivalDocument, act: Act, at: number): FestivalDocument {
  if (festival.acts.length >= FESTIVAL_LIMITS.acts) return festival
  const id = festival.acts.some((one) => one.id === act.id) ? freeId(festival) : act.id
  return { ...festival, acts: [...festival.acts.slice(0, at), { ...act, id }, ...festival.acts.slice(at)] }
}
export const putOnDay = (festival: FestivalDocument, id: number, day: number): FestivalDocument => ({ ...festival, acts: festival.acts.map((act) => (act.id === id ? { ...act, day } : act)) })

/** Puts an entry into a tier, before another one of it or at its end. */
export function moveAct(festival: FestivalDocument, id: number, tier: Tier, before: number | null): FestivalDocument {
  const moved = festival.acts.find((act) => act.id === id)
  if (!moved || before === id) return festival
  const rest = festival.acts.filter((act) => act !== moved), at = before === null ? -1 : rest.findIndex((act) => act.id === before)
  return { ...festival, acts: at < 0 ? [...rest, { ...moved, tier }] : [...rest.slice(0, at), { ...moved, tier }, ...rest.slice(at)] }
}
/** One place earlier or later among the entries it stands with. */
export function shiftAct(festival: FestivalDocument, id: number, by: -1 | 1): FestivalDocument {
  const act = festival.acts.find((one) => one.id === id)
  if (!act) return festival
  const near = actsOn(festival, act.day).filter(({ tier }) => tier === act.tier), to = near.indexOf(act) + by
  if (to < 0 || to >= near.length) return festival
  return moveAct(festival, id, act.tier, by < 0 ? near[to].id : near[to + 1]?.id ?? null)
}

/** Another number of days. Everybody is spread over them, tier by tier, so that each day has its headliner; the days from the last time come back where they fit. */
export function splitDays(festival: FestivalDocument, days: DayCount): FestivalDocument {
  if (days === 1 || days === festival.days) return { ...festival, days }
  const used = new Set(festival.acts.map(({ day }) => day))
  if (festival.days === 1 && used.size > 1 && Math.max(...used) === days - 1) return { ...festival, days }
  const placed = [0, 0, 0]
  return { ...festival, days, acts: festival.acts.map((act) => ({ ...act, day: placed[act.tier]++ % days })) }
}

/** A bill from the artists the member has seen, the ones seen most first. */
export function billFromSeen(festival: FestivalDocument, seen: ReadonlyArray<Found & { times: number }>): FestivalDocument {
  const some = [...seen].sort((a, b) => b.times - a.times || byName(a, b)).slice(0, 24), days = festival.days
  const heads = days, middle = heads + Math.max(days * 2, Math.round((some.length - heads) * 0.35))
  const acts = some.map(({ name, artist, spotify }, i): Act => ({ id: i + 1, name: name.slice(0, FESTIVAL_LIMITS.artist), tier: i < heads ? 0 : i < middle ? 1 : 2, day: i % days, ...(artist && { artist }), ...(spotify && { spotify }) }))
  return { ...festival, acts }
}

export const billWords = ({ acts, days }: FestivalDocument) => [`${acts.length} ${acts.length === 1 ? 'artist' : 'artists'}`, ...(days > 1 ? [`${days} days`] : [])].join(', ')

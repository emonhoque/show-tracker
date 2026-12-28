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
export const isOnBill = ({ acts }: FestivalDocument, name: string) => acts.some((act) => actKey(act.name) === actKey(name))
/** The acts of one day, or of the whole bill while it is not split. */
export const actsOn = ({ acts, days }: FestivalDocument, day: number) => (days === 1 ? acts : acts.filter((act) => act.day === day))

/** Adds an artist: as the headliner where the day has none, else at the end of the undercard. One who is on the bill, or finds it full, changes nothing. */
export function addAct(festival: FestivalDocument, found: Found, day: number): FestivalDocument {
  const name = found.name.trim().replace(/\s+/g, ' ').slice(0, FESTIVAL_LIMITS.artist)
  if (!name || festival.acts.length >= FESTIVAL_LIMITS.acts || isOnBill(festival, name)) return festival
  const tier: Tier = actsOn(festival, day).some((act) => act.tier === 0) ? 2 : 0
  return { ...festival, acts: [...festival.acts, { name, tier, day, ...(found.artist && { artist: found.artist }), ...(found.spotify && { spotify: found.spotify }) }] }
}
export const removeAct = (festival: FestivalDocument, name: string): FestivalDocument => ({ ...festival, acts: festival.acts.filter((act) => actKey(act.name) !== actKey(name)) })
export const putOnDay = (festival: FestivalDocument, name: string, day: number): FestivalDocument => ({ ...festival, acts: festival.acts.map((act) => (actKey(act.name) === actKey(name) ? { ...act, day } : act)) })

/** Puts an artist into a tier, before another one of it or at its end. */
export function moveAct(festival: FestivalDocument, name: string, tier: Tier, before: string | null): FestivalDocument {
  const moved = festival.acts.find((act) => actKey(act.name) === actKey(name))
  if (!moved || (before !== null && actKey(before) === actKey(name))) return festival
  const rest = festival.acts.filter((act) => act !== moved), at = before === null ? -1 : rest.findIndex((act) => actKey(act.name) === actKey(before))
  return { ...festival, acts: at < 0 ? [...rest, { ...moved, tier }] : [...rest.slice(0, at), { ...moved, tier }, ...rest.slice(at)] }
}
/** One place earlier or later among the artists it stands with. */
export function shiftAct(festival: FestivalDocument, name: string, by: -1 | 1): FestivalDocument {
  const act = festival.acts.find((one) => actKey(one.name) === actKey(name))
  if (!act) return festival
  const near = actsOn(festival, act.day).filter(({ tier }) => tier === act.tier), to = near.indexOf(act) + by
  if (to < 0 || to >= near.length) return festival
  return moveAct(festival, name, act.tier, by < 0 ? near[to].name : near[to + 1]?.name ?? null)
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
  const acts = some.map(({ name, artist, spotify }, i): Act => ({ name: name.slice(0, FESTIVAL_LIMITS.artist), tier: i < heads ? 0 : i < middle ? 1 : 2, day: i % days, ...(artist && { artist }), ...(spotify && { spotify }) }))
  return { ...festival, acts }
}

export const billWords = ({ acts, days }: FestivalDocument) => [`${acts.length} ${acts.length === 1 ? 'artist' : 'artists'}`, ...(days > 1 ? [`${days} days`] : [])].join(', ')

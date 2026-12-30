// A dream festival (FT-0395): a lineup the member invents, and the poster drawn from it. It is a document of its own. Nothing here is a show, an artist
// in Show Tracker or an attendance, so no statistic, badge, goal or recommendation can ever count it.

/** The edition of the drawings, as for the stubs (STUB_FORMAT): a festival that is not touched keeps the poster it was given. */
export const FESTIVAL_FORMAT = 1
/** `acts` counts the entries of the bill, `together` the artists of one of them, and `names` all artists on it, so that a document stays small. */
export const FESTIVAL_LIMITS = { name: 40, artist: 60, acts: 120, together: 8, names: 240, label: 40, location: 60 } as const

/** Headliner, middle of the bill, undercard. */
export type Tier = 0 | 1 | 2
export const TIERS = ['Headliners', 'Middle', 'Undercard'] as const
export type DayCount = 1 | 2 | 3 | 4
const DAYS: Record<DayCount, readonly string[]> = { 1: [''], 2: ['Saturday', 'Sunday'], 3: ['Friday', 'Saturday', 'Sunday'], 4: ['Thursday', 'Friday', 'Saturday', 'Sunday'] }
export const daysOf = ({ days }: Pick<FestivalDocument, 'days'>) => DAYS[days]

/** An artist as the member wrote or chose it: in Show Tracker and at Spotify, where one was found. A name alone is as good. */
export interface Found { name: string; artist?: string; spotify?: string }
/** One set of the bill, as Show Tracker sees sets: played alone or back to back, and still one. */
export interface Act {
  /** Its number on this bill, from 1 to the limit. Everything is done to a number and never to a name: one artist may be on the bill as often as the member likes. */
  id: number
  /** One artist, or those who play it back to back, in the order they are written. */
  artists: Found[]
  /** A set label in the member's own words, such as Sunrise Set. */
  label?: string
  tier: Tier
  /** Its day, from 0. Kept while the bill is not split, so that splitting it again gives the same days. */
  day: number
}

export const POSTER_DESIGNS = [
  'dusk', 'lights', 'meadow', 'tide', 'print', 'midnight', 'warehouse', 'acid', 'desert', 'gloss', 'psychedelic', 'blueprint', 'underground', 'swiss', 'retrofuture', 'botanical', 'brutalist', 'chrome', 'celestial', 'riso',
] as const
export type PosterDesign = (typeof POSTER_DESIGNS)[number]
export const POSTER_COLORS = 3

export interface FestivalDocument {
  format: typeof FESTIVAL_FORMAT
  name: string
  /** Where it takes place, in the member's own words. It is not looked up and is no venue; without words there is none. */
  location?: string
  /** Where the poster says it: above the lineup, which is also meant without a choice, or below. Kept while there is no location. */
  locationAt?: 'top' | 'bottom'
  design: PosterDesign
  color: number
  /** Everybody by size, or everybody the same and by name. */
  order: 'billing' | 'az'
  days: DayCount
  /** In the member's order inside each tier. */
  acts: Act[]
}

export const newFestival = (): FestivalDocument => ({ format: FESTIVAL_FORMAT, name: '', design: 'dusk', color: 0, order: 'billing', days: 1, acts: [] })

/** Any words on one line; without words there is no location, and the poster is drawn as if there had never been one. */
export function placeAt(festival: FestivalDocument, location: string): FestivalDocument {
  const next = { ...festival, location: location.slice(0, FESTIVAL_LIMITS.location) }
  if (!location.trim()) delete (next as Partial<FestivalDocument>).location
  return next
}

export const actKey = (name: string) => name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-US')
/** "Fen b2b Umber", as Show Tracker writes such a set everywhere. */
export const actName = ({ artists }: Pick<Act, 'artists'>) => artists.map(({ name }) => name).join(' b2b ')
export const byName = (a: Pick<Act, 'artists'>, b: Pick<Act, 'artists'>) => actName(a).localeCompare(actName(b), 'en', { sensitivity: 'base' })
/** No room for another artist, or for another entry. */
export const isFull = ({ acts }: FestivalDocument) => acts.length >= FESTIVAL_LIMITS.acts || acts.reduce((sum, { artists }) => sum + artists.length, 0) >= FESTIVAL_LIMITS.names
const freeId = ({ acts }: FestivalDocument) => { const taken = new Set(acts.map(({ id }) => id)); let id = 1; while (taken.has(id)) id++; return id }
/** The acts of one day, or of the whole bill while it is not split. */
export const actsOn = ({ acts, days }: FestivalDocument, day: number) => (days === 1 ? acts : acts.filter((act) => act.day === day))

const tidy = ({ name: typed, artist, spotify }: Found): Found | null => {
  const name = typed.trim().replace(/\s+/g, ' ').slice(0, FESTIVAL_LIMITS.artist)
  return name ? { name, ...(artist && { artist }), ...(spotify && { spotify }) } : null
}
const change = (festival: FestivalDocument, id: number, to: (act: Act) => Act): FestivalDocument => ({ ...festival, acts: festival.acts.map((act) => (act.id === id ? to(act) : act)) })

/** Adds an artist: as the headliner where the day has none, else at the end of the undercard. A full bill stays as it is. */
export function addAct(festival: FestivalDocument, found: Found, day: number): FestivalDocument {
  const one = tidy(found)
  if (!one || isFull(festival)) return festival
  const tier: Tier = actsOn(festival, day).some((act) => act.tier === 0) ? 2 : 0
  return { ...festival, acts: [...festival.acts, { id: freeId(festival), artists: [one], tier, day }] }
}
export const removeAct = (festival: FestivalDocument, id: number): FestivalDocument => ({ ...festival, acts: festival.acts.filter((act) => act.id !== id) })
/** Takes a removal back: the same entry at the place it had, whatever has been changed on the bill since. */
export function returnAct(festival: FestivalDocument, act: Act, at: number): FestivalDocument {
  if (isFull(festival)) return festival
  const id = festival.acts.some((one) => one.id === act.id) ? freeId(festival) : act.id
  return { ...festival, acts: [...festival.acts.slice(0, at), { ...act, id }, ...festival.acts.slice(at)] }
}
export const putOnDay = (festival: FestivalDocument, id: number, day: number) => change(festival, id, (act) => ({ ...act, day }))

const hasRoom = (act: Act | undefined, more = 1) => Boolean(act) && act!.artists.length + more <= FESTIVAL_LIMITS.together
/** Another artist plays this set too. */
export function playWith(festival: FestivalDocument, id: number, found: Found): FestivalDocument {
  const one = tidy(found), names = festival.acts.reduce((sum, { artists }) => sum + artists.length, 0)
  if (!one || names >= FESTIVAL_LIMITS.names || !hasRoom(festival.acts.find((act) => act.id === id))) return festival
  return change(festival, id, (act) => ({ ...act, artists: [...act.artists, one] }))
}
/** Makes one set of two that are on the bill. It stays where the first one is; its label counts, or else that of the other. */
export function joinActs(festival: FestivalDocument, id: number, other: number): FestivalDocument {
  const here = festival.acts.find((act) => act.id === id), joins = festival.acts.find((act) => act.id === other)
  if (id === other || !joins || !hasRoom(here, joins.artists.length)) return festival
  const label = here!.label ?? joins.label
  return change(removeAct(festival, other), id, (act) => ({ ...act, artists: [...act.artists, ...joins.artists], ...(label && { label }) }))
}
/** Takes one artist of a back-to-back set into another set of the bill. */
export function playElsewhere(festival: FestivalDocument, id: number, at: number, other: number): FestivalDocument {
  const one = festival.acts.find((act) => act.id === id), found = one?.artists[at]
  if (!found || one.artists.length < 2 || id === other || !hasRoom(festival.acts.find((act) => act.id === other))) return festival
  return change(playWithout(festival, id, at), other, (act) => ({ ...act, artists: [...act.artists, found] }))
}
/** Gives one artist of a back-to-back set an entry of their own, on the same day; the set keeps its label. */
export function playAlone(festival: FestivalDocument, id: number, at: number, tier: Tier, before: number | null): FestivalDocument {
  const one = festival.acts.find((act) => act.id === id), found = one?.artists[at]
  if (!found || one.artists.length < 2 || festival.acts.length >= FESTIVAL_LIMITS.acts) return festival
  const rest = playWithout(festival, id, at), next: Act = { id: freeId(festival), artists: [found], tier, day: one.day }, to = before === null ? -1 : rest.acts.findIndex((act) => act.id === before)
  return { ...rest, acts: to < 0 ? [...rest.acts, next] : [...rest.acts.slice(0, to), next, ...rest.acts.slice(to)] }
}
/**
 * Takes one change of the bill back, whatever has been changed elsewhere on it since: the entries it touched are as they were, all others stay. Null where one
 * of them is no longer as that change left it, or where there is no room any more.
 */
export function undoActs(festival: FestivalDocument, before: FestivalDocument, after: FestivalDocument): FestivalDocument | null {
  const words = (act?: Act) => act && JSON.stringify([act.id, act.artists, act.label, act.tier, act.day]), of = ({ acts }: FestivalDocument, id: number) => acts.find((act) => act.id === id)
  const touched = [...new Set([...before.acts, ...after.acts].map(({ id }) => id))].filter((id) => words(of(before, id)) !== words(of(after, id)))
  // An entry that change took away is not in the way; its number may have been given to another one since.
  if (touched.some((id) => of(after, id) && words(of(festival, id)) !== words(of(after, id)))) return null
  let next = { ...festival, acts: festival.acts.flatMap((act) => (touched.includes(act.id) && of(after, act.id) ? of(before, act.id) ?? [] : act)) }
  before.acts.forEach((act, at) => { if (!of(after, act.id)) next = { ...next, acts: [...next.acts.slice(0, at), of(next, act.id) ? { ...act, id: freeId(next) } : act, ...next.acts.slice(at)] } })
  return next.acts.length > FESTIVAL_LIMITS.acts || next.acts.reduce((sum, { artists }) => sum + artists.length, 0) > FESTIVAL_LIMITS.names ? null : next
}
/** Takes one artist out of a back-to-back set; the last one stays. */
export const playWithout = (festival: FestivalDocument, id: number, at: number) => change(festival, id, (act) => (act.artists.length > 1 ? { ...act, artists: act.artists.filter((_, i) => i !== at) } : act))
/** A set label, any words on one line; without words there is none. */
export const labelAct = (festival: FestivalDocument, id: number, label: string) => change(festival, id, ({ id, artists, tier, day }) => ({ id, artists, ...(label.trim() && { label: label.slice(0, FESTIVAL_LIMITS.label) }), tier, day }))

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
  const some = [...seen].sort((a, b) => b.times - a.times || a.name.localeCompare(b.name, 'en', { sensitivity: 'base' })).slice(0, 24), days = festival.days
  const heads = days, middle = heads + Math.max(days * 2, Math.round((some.length - heads) * 0.35))
  const acts = some.map(({ name, artist, spotify }, i): Act => ({ id: i + 1, artists: [{ name: name.slice(0, FESTIVAL_LIMITS.artist), ...(artist && { artist }), ...(spotify && { spotify }) }], tier: i < heads ? 0 : i < middle ? 1 : 2, day: i % days }))
  return { ...festival, acts }
}

export const billWords = ({ acts, days }: FestivalDocument) => [`${acts.length} ${acts.length === 1 ? 'set' : 'sets'}`, ...(days > 1 ? [`${days} days`] : [])].join(', ')

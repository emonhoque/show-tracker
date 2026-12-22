import { DEFINITIONS, secretTwinKey } from '@/lib/achievements/catalogue'
import type { Award } from '@/lib/achievements/present'
import { countryName } from '@/lib/venue-region'
import {
  countryOf, isEarlyShow, isNewYearsEveShow, isNightShow, isWeekendShow, LEGACY_PREFIX, othersGoing, peopleGoing, qualifications,
  qualifyingGroups, showsByRecord, sortShows, type Evidence, type RuleInput, type RuleShow,
} from '@/lib/achievements/rules'

export type RecordKind = 'shows' | 'artist' | 'venue' | 'group' | 'merch' | 'member'
export type QualifyingRecord = { kind: RecordKind; id: string; count?: number } | { label: string; count?: number }
export type QualifyingRecords = Record<string, QualifyingRecord[]>

export function evidenceRecords(evidence: Evidence | null): QualifyingRecord[] {
  if (!evidence) return []
  return [
    ...(['artist', 'venue', 'group'] as const).flatMap((kind) => evidence[kind] ? [{ kind, id: evidence[kind] }] : []),
    ...(evidence.shows ?? []).map((id) => ({ kind: 'shows' as const, id })),
    ...(evidence.merch ?? []).map((id) => ({ kind: 'merch' as const, id })),
  ]
}

export const recordKey = (record: QualifyingRecord) => 'id' in record ? `${record.kind}:${record.id}` : record.label

const SUBJECT_KINDS: ReadonlySet<RecordKind> = new Set(['artist', 'venue', 'group'])
const isShow = (record: QualifyingRecord) => 'id' in record && record.kind === 'shows'

/**
 * Recorded edition evidence as the member reads it (FC-048, QA-006). When the evidence names shows, its artist, venue
 * or event group reference is the subject those shows have in common, not another record: one attendance with its
 * artist is one record. Without shows, every reference is a record, as before.
 */
export function recordedEvidence(records: readonly QualifyingRecord[]) {
  if (!records.some(isShow)) return { subject: [] as QualifyingRecord[], items: [...records] }
  const subject = records.filter((record) => 'id' in record && SUBJECT_KINDS.has(record.kind))
  return { subject, items: records.filter((record) => !subject.includes(record)) }
}

/**
 * The size shown on a yearly edition (FC-048, QA-006): its distinct shows, recorded or current, when it names any
 * (separate visits stay separate; a subject reference adds none); otherwise its distinct records.
 */
export function editionCount(recorded: readonly QualifyingRecord[], current: readonly QualifyingRecord[]): { count: number; unit: 'show' | 'record' } {
  const all = [...recorded, ...current]
  const shows = new Set(all.filter(isShow).map(recordKey))
  if (shows.size) return { count: shows.size, unit: 'show' }
  return { count: new Set(all.map(recordKey)).size, unit: 'record' }
}

function counted(
  records: ReadonlyMap<string, readonly RuleShow[]>, minimum: number,
  identify: (key: string, example: RuleShow) => QualifyingRecord,
): QualifyingRecord[] {
  return [...records].filter(([, shows]) => shows.length >= minimum)
    .sort(([a, left], [b, right]) => right.length - left.length || a.localeCompare(b))
    .map(([key, shows]) => ({ ...identify(key, shows[0]), count: shows.length }))
}

function artistRecords(shows: readonly RuleShow[], minimum: number, billing?: string) {
  const eligible = (show: RuleShow) => show.artists.filter((artist) => !billing || artist.billing === billing)
  return counted(showsByRecord(shows, (show) => eligible(show).map((artist) => artist.key)), minimum, (key, show) => {
    const artist = eligible(show).find((entry) => entry.key === key)!
    return artist.artistId ? { kind: 'artist', id: artist.artistId } : { label: artist.name }
  })
}

const showRecords = (shows: readonly RuleShow[]): QualifyingRecord[] => shows.map(({ id }) => ({ kind: 'shows', id }))

/** Uses the same selected lineups, identity keys and rules as evaluation. These records are live, never award metadata. */
export function currentQualifyingRecords(input: RuleInput, awards: readonly Award[]): QualifyingRecords {
  const requested = awards.filter((award) => !award.evidence || award.tier?.track === 'co_attendance' ||
    ['artist_devotee', 'artist_fan', 'the_crew', 'social_butterfly', 'home_turf', 'city_hopper'].includes(award.key))
  if (!requested.length) return {}

  const live = new Map(qualifications(input).map((item) => [`${item.key}|${item.scopeYear ?? ''}`, item]))
  const shows = sortShows(input.shows)
  const byYear = new Map<number, RuleShow[]>()
  const groups = requested.some((award) => award.key === 'festival_finisher' || award.key === 'on_the_road')
    ? qualifyingGroups(input, shows) : []
  for (const show of shows) {
    const year = Number(show.date.slice(0, 4))
    const list = byYear.get(year) ?? []
    list.push(show)
    byYear.set(year, list)
  }
  const result: QualifyingRecords = {}
  for (const award of requested) {
    const key = DEFINITIONS[award.key]?.supersededBy ?? award.key
    const match = live.get(`${key}|${award.scopeYear ?? ''}`)
    if (!match) continue
    const inScope = award.scopeYear === null ? shows : byYear.get(award.scopeYear) ?? []
    const track = award.tier?.track
    let records: QualifyingRecord[]
    if (key === 'artist_devotee' || key === 'artist_fan') {
      records = artistRecords(inScope, key === 'artist_devotee' ? 5 : 3)
    } else if (key === 'headliner_collector' || track === 'artist_discovery') {
      records = artistRecords(inScope, 1, key === 'headliner_collector' ? 'Headliner' : undefined)
    } else if (key === 'venue_regular' || track === 'venue_exploration') {
      records = counted(showsByRecord(inScope, (show) => [show.venueKey]), key === 'venue_regular' ? 5 : 1,
        (venue, show) => show.venueId ? { kind: 'venue', id: show.venueId } : { label: show.venueName || venue.slice(5).split('|')[0] })
    } else if (key === 'home_turf' || key === 'city_hopper' || track === 'new_territory') {
      records = counted(showsByRecord(inScope, (show) => [show.cityKey]), key === 'home_turf' ? 10 : 1,
        (city, show) => ({ label: show.cityName || city.slice(5) }))
    } else if (track === 'around_the_world') {
      records = counted(showsByRecord(inScope, countryOf), 1, (country) => ({ label: countryName(country) ?? country }))
    } else if (track === 'co_attendance' || key === 'the_crew' || key === 'social_butterfly') {
      // Members are named; people who attended before having an account (MAINT-15 D3) are only counted, so no legacy
      // identity or its mapping to an account is ever shown.
      const people = counted(showsByRecord(inScope, (show) => othersGoing(show, input.userId)),
        award.tier?.threshold ?? 1, (id) => ({ kind: 'member', id }))
      const members = people.filter((record) => 'id' in record && !record.id.startsWith(LEGACY_PREFIX))
      const unclaimed = people.length - members.length
      records = unclaimed > 0
        ? [...members, { label: unclaimed === 1 ? '1 person without an account yet' : `${unclaimed} people without an account yet` }]
        : members
    } else if (key === 'solo_adventurer' || key === 'squad_goals') {
      records = showRecords(inScope.filter((show) => show.going.has(input.userId) && (key === 'solo_adventurer' ? peopleGoing(show) === 1 : peopleGoing(show) >= 6)))
    } else if (key === 'night_owl' || key === 'early_bird_v2' || key === 'new_years_eve' || key === 'weekend_warrior') {
      const test = { night_owl: isNightShow, early_bird_v2: isEarlyShow, new_years_eve: isNewYearsEveShow, weekend_warrior: isWeekendShow }[key]
      records = showRecords(inScope.filter(test))
    } else if (key === 'local_champion') {
      records = [...artistRecords(inScope, 1, 'Local'), ...showRecords(inScope.filter((show) => show.artists.some((artist) => artist.billing === 'Local')))]
    } else if (key === 'festival_debut') {
      records = counted(showsByRecord(inScope.filter((show) => show.groupType === 'festival'), (show) => [show.groupId]),
        1, (id) => ({ kind: 'group', id }))
    } else if (key === 'festival_finisher' || key === 'on_the_road') {
      const ids = new Set(groups.flatMap((group) => group.key === key && group.scopeYear === award.scopeYear && group.evidence.group
        ? [group.evidence.group] : []))
      records = [...ids].map((id) => ({ kind: 'group', id }))
    } else if (track === 'artist_collection') {
      const artists = new Map(input.merch.flatMap((item) => item.artistKey ? [[item.artistKey, item] as const] : []))
      records = [...artists].map(([artist, item]) => item.artistId
        ? { kind: 'artist', id: item.artistId } : { label: item.artistName || artist.slice(5) })
    } else if (award.secret) {
      const secret = input.secrets?.find((definition) => definition.key === key || secretTwinKey(definition.key) === key)
      records = !secret ? [] : award.secret.kind === 'merch'
        ? input.merch.filter((item) => item.spotifyId === secret.spotifyId).map(({ id }) => ({ kind: 'merch', id }))
        : showRecords(inScope.filter((show) => show.artists.some((artist) => artist.spotifyId === secret.spotifyId)))
    } else {
      records = evidenceRecords(match.evidence)
    }
    if (records.length) result[award.id] = records
  }
  return result
}

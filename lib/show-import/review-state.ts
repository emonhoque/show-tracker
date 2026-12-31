// The state of one package review (V2.2.5) and everything that changes it. Pure: the screens call these, the tests too, and nothing here saves.
import { hasShowStarted } from '@/lib/attendance'
import { zoneOfShow } from '@/lib/show-calendar'
import type { ImportManifest } from '@/lib/show-import/contract'
import { describeEnrichment, openPresales, type EnrichmentChoice, type EnrichmentProposal } from '@/lib/show-import/enrichment'
import {
  assessShow, atVenueClock, effectiveVenue, entityKey, initialEntityState, packageZone, presaleProblem, showDraftsFrom, zoneQuestion,
  type Candidate, type EntityKind, type EntityState, type ExistingArtist, type ExistingGroup, type ExistingShow, type ExistingVenue, type PosterState, type PresaleChoice,
  type Resolution, type ResolveResult, type ReviewContext, type ShowAssessment, type ShowDraft,
} from '@/lib/show-import/review'
import { sameClock } from '@/lib/venue-time-zone'

export type AnyCandidate = Candidate<ExistingVenue> | Candidate<ExistingArtist> | Candidate<ExistingGroup>

export interface ReviewState {
  manifest: ImportManifest
  resolved: ResolveResult
  entities: ReadonlyMap<string, EntityState>
  /** The entries that needed a decision when the package was opened: they stay listed, so that an answer can be changed. */
  asked: ReadonlySet<string>
  shows: readonly ShowDraft[]
  /** Which existing show an entry updates. Without an answer the one exact match is used; `null` is "not that show". */
  matches: ReadonlyMap<string, EnrichmentChoice | null>
  /** Answers about details of venues and artists that exist. */
  details: ReadonlyMap<string, boolean>
  /** By venue: the zone its times were confirmed to be in. */
  zones: ReadonlyMap<string, string>
}

const entries = (manifest: ImportManifest): Array<[EntityKind, string]> => [
  ...manifest.venues.map(({ ref }): [EntityKind, string] => ['venue', ref]), ...manifest.artists.map(({ ref }): [EntityKind, string] => ['artist', ref]),
  ...(manifest.groups ?? []).map(({ ref }): [EntityKind, string] => ['group', ref]),
]

/** The review of a package that was just compared. `before`: the same package was reviewed already, so the decisions stay and only the records are new. */
export function startReview(manifest: ImportManifest, found: ResolveResult, before?: ReviewState): ReviewState {
  const resolved = before ? keepPicked(found, before.resolved) : found
  const fresh = new Map(entries(manifest).map(([kind, ref]) => [entityKey(kind, ref), initialEntityState(manifest, kind, ref, resolved)]))
  const asked = new Set([...fresh].flatMap(([key, state]) => (state.resolution ? [] : [key])))
  if (!before) return { manifest, resolved, entities: fresh, asked, shows: showDraftsFrom(manifest), matches: new Map(), details: new Map(), zones: new Map() }
  const entities = new Map([...fresh].map(([key, state]) => [key, before.entities.get(key)?.resolution ? { ...state, resolution: before.entities.get(key)!.resolution } : state]))
  return { ...before, manifest, resolved, entities, asked: new Set([...before.asked, ...asked]) }
}

/** Records an administrator found by searching are not in a new answer of the server: they are kept. */
function keepPicked(found: ResolveResult, before: ResolveResult): ResolveResult {
  const merge = <T extends { id: string; reason: string }>(now: readonly T[] = [], old: readonly T[] = []) => [...now, ...old.filter((item) => item.reason === 'picked' && !now.some(({ id }) => id === item.id))]
  const refs = (a: object, b: object) => [...new Set([...Object.keys(a), ...Object.keys(b)])]
  return {
    ...found,
    venues: Object.fromEntries(refs(found.venues, before.venues).map((ref) => [ref, merge(found.venues[ref], before.venues[ref])])),
    groups: Object.fromEntries(refs(found.groups, before.groups).map((ref) => [ref, merge(found.groups[ref], before.groups[ref])])),
    artists: Object.fromEntries(refs(found.artists, before.artists).map((ref) => [ref, { spotify: found.artists[ref]?.spotify ?? null, candidates: merge(found.artists[ref]?.candidates, before.artists[ref]?.candidates) }])),
  }
}

export function decide(state: ReviewState, kind: EntityKind, ref: string, resolution: Resolution | null): ReviewState {
  const key = entityKey(kind, ref)
  const now = state.entities.get(key) ?? initialEntityState(state.manifest, kind, ref, state.resolved)
  return { ...state, entities: new Map(state.entities).set(key, { ...now, resolution }) }
}

/** Uses a record of Show Tracker, whether it was suggested or found by searching. */
export function pickRecord(state: ReviewState, kind: EntityKind, ref: string, record: AnyCandidate): ReviewState {
  const { resolved } = state
  const add = (list: readonly AnyCandidate[] = []) => (list.some(({ id }) => id === record.id) ? [...list] : [...list, record]) as never[]
  const next: ResolveResult = kind === 'venue' ? { ...resolved, venues: { ...resolved.venues, [ref]: add(resolved.venues[ref]) } }
    : kind === 'group' ? { ...resolved, groups: { ...resolved.groups, [ref]: add(resolved.groups[ref]) } }
    : { ...resolved, artists: { ...resolved.artists, [ref]: { spotify: resolved.artists[ref]?.spotify ?? null, candidates: add(resolved.artists[ref]?.candidates) } } }
  return decide({ ...state, resolved: next }, kind, ref, { mode: 'existing', id: record.id })
}

export const acceptSuggestions = (state: ReviewState): ReviewState => ({
  ...state, entities: new Map([...state.entities].map(([key, entry]) => [key, !entry.resolution && entry.suggestion ? { ...entry, resolution: entry.suggestion } : entry])),
})

export const createWithoutSpotify = (state: ReviewState, refs: readonly string[]): ReviewState => refs.reduce((now, ref) => decide(now, 'artist', ref, { mode: 'new', spotify: false }), state)

/** The answer to a question about a venue's clock: its times are read in this zone. The venue stays listed, so that the answer can be looked at again. */
export const confirmZone = (state: ReviewState, ref: string, zone: string): ReviewState =>
  ({ ...state, zones: new Map(state.zones).set(ref, zone), asked: new Set(state.asked).add(entityKey('venue', ref)) })

/** Gives a new venue of the package this zone. Chosen by a person, it is confirmed with that. */
export const takeZone = (state: ReviewState, ref: string, zone: string): ReviewState => confirmZone(
  { ...state, manifest: { ...state.manifest, venues: state.manifest.venues.map((venue) => (venue.ref === ref ? { ...venue, time_zone: zone } : venue)) } }, ref, zone)

export const changeShow = (state: ReviewState, importId: string, patch: Partial<ShowDraft>): ReviewState =>
  ({ ...state, shows: state.shows.map((show) => (show.import_id === importId ? { ...show, ...patch } : show)) })

/** The review as its screens and rules read it: every show on the clock of its venue. */
export function reviewContext(state: ReviewState, posters: ReadonlyMap<string, PosterState>, now?: Date): ReviewContext {
  const { manifest, resolved, entities, details, zones } = state
  return { manifest, resolved, entities, details, zones, posters, now, shows: state.shows.map((show) => atVenueClock({ manifest, resolved, entities }, show)) }
}

// ---- What happens to each show -------------------------------------------------------------------------------------------------

export type Plan = { show: ShowDraft; assessment: ShowAssessment; presales: PresaleChoice[] } & (
  | { do: 'create'; ready: boolean }
  /** `ready` is false while a note of the package is unread, the clock of its times is not confirmed (`zoneOpen`), the show is gone, or two entries update it. `nothing`: it has all of this already. */
  | { do: 'update'; ready: boolean; target: ExistingShow | null; proposals: EnrichmentProposal[]; approved: string[]; flagsChecked: boolean; suggested: boolean; twice: boolean; zoneOpen: boolean; nothing: boolean }
)
export type UpdatePlan = Extract<Plan, { do: 'update' }>

const exactMatch = (show: ShowDraft, assessment: ShowAssessment) => {
  if (!show.time) return null
  const found = assessment.duplicates.filter((item) => item.kind === 'confirmed' && !item.id.startsWith('pkg:'))
  return found.length === 1 ? found[0].id : null
}

export function planShows(ctx: ReviewContext, matches: ReviewState['matches']): Plan[] {
  const plans = ctx.shows.map((show): Plan => {
    const assessment = assessShow(ctx, show)
    const answer = matches.get(show.import_id)
    const suggested = answer === undefined ? exactMatch(show, assessment) : null
    const targetId = answer?.targetId ?? suggested
    const zone = effectiveVenue(ctx, show.venue).zone
    if (!targetId) return { do: 'create', show, assessment, ready: assessment.status === 'ready', presales: usablePresales(show, zone, ctx.now) }
    const target = ctx.resolved.shows.find((item) => item.id === targetId && item.date === show.date && item.enrichment) ?? null
    const proposals = target ? describeEnrichment(ctx, show, target).proposals : []
    const keys = new Set(proposals.map(({ key }) => key))
    // What only fills an empty field goes in unless it is unticked; everything else waits for its own tick.
    const approved = answer ? answer.approved.filter((key) => keys.has(key)) : proposals.filter(({ review }) => !review).map(({ key }) => key)
    const flagsChecked = answer?.flagsChecked ?? show.flags_checked
    const presales = target ? openPresales(show, target, target.enrichment?.zone ?? null, ctx.now) : []
    const zoneOpen = Boolean(target) && readsClocks(show) && updateZoneOpen(ctx, show, target!)
    return { do: 'update', show, assessment, target, proposals, approved, flagsChecked, presales, suggested: suggested !== null, twice: false, zoneOpen, nothing: Boolean(target) && !proposals.length && !presales.length,
      ready: Boolean(target) && !zoneOpen && (!show.review_flags.length || flagsChecked) }
  })
  const uses = new Map<string, number>()
  const wanted = (plan: Plan): plan is UpdatePlan => plan.do === 'update' && plan.show.selected && !plan.nothing && Boolean(plan.target)
  for (const plan of plans) if (wanted(plan)) uses.set(plan.target!.id, (uses.get(plan.target!.id) ?? 0) + 1)
  return plans.map((plan) => (wanted(plan) && uses.get(plan.target!.id)! > 1 ? { ...plan, twice: true, ready: false } : plan))
}

/** Whether an update would take a time of the package, which means nothing without its zone. */
const readsClocks = (show: ShowDraft) => show.lineup.some(({ starts }) => starts) || show.schedule.length > 0 || show.presales.some(({ time_zone }) => !time_zone)
function updateZoneOpen(ctx: ReviewContext, show: ShowDraft, target: ExistingShow): boolean {
  if (effectiveVenue(ctx, show.venue).resolved) return zoneQuestion(ctx, show.venue) !== null
  // The venue is still to decide, and the question comes with it.
  const named = packageZone(ctx, show.venue)
  return Boolean(named) && !sameClock(named!, zoneOfShow(target.enrichment?.zone))
}

const usablePresales = (show: ShowDraft, zone: string | null, now?: Date) => show.presales.filter((presale) => !presaleProblem(presale, zone, now))

/** The shows on the same date that an entry could update. */
export const possibleTargets = (ctx: ReviewContext, show: ShowDraft) => ctx.resolved.shows.filter((item) => item.date === show.date && item.enrichment)

/** The words under a show in the list: what is open, or what will happen. `tone` only colours what needs the administrator. */
export function planWords(plan: Plan): Array<{ text: string; tone: 'open' | 'wrong' | 'quiet' }> {
  if (plan.do === 'create') {
    return plan.assessment.issues.map(({ short, level }) => ({ text: short, tone: level === 'warning' ? 'quiet' : level === 'review' ? 'open' : 'wrong' }))
  }
  if (!plan.target) return [{ text: 'The matching show changed', tone: 'open' }]
  if (plan.twice) return [{ text: 'Two entries update the same show', tone: 'open' }]
  if (plan.zoneOpen) return [{ text: 'Time zone to confirm', tone: 'open' }]
  if (!plan.ready) return [{ text: 'Note from the package', tone: 'open' }]
  if (plan.nothing) return [{ text: 'Already in Show Tracker', tone: 'quiet' }]
  const open = plan.proposals.length - plan.approved.length
  const count = plan.approved.length
  return [
    { text: count ? `Adds ${count} ${count === 1 ? 'detail' : 'details'} to a show you have` : 'Already in Show Tracker', tone: 'quiet' },
    ...(open ? [{ text: `${open} to approve`, tone: 'open' as const }] : []),
  ]
}

/** What the import will do: the shows it adds and those it updates. An entry with something open stays out. */
export function chosen(plans: readonly Plan[]) {
  const creates = plans.flatMap((plan) => (plan.do === 'create' && plan.show.selected && plan.ready ? [plan] : []))
  const updates = plans.flatMap((plan) => (plan.do === 'update' && plan.show.selected && plan.ready && (plan.approved.length > 0 || plan.presales.some(({ selected }) => selected)) ? [plan] : []))
  const open = plans.filter((plan) => plan.show.selected && !plan.ready && !(plan.do === 'update' && plan.nothing)).length
  return { creates, updates, open }
}

/** The review with only the shows that are created: the summary and the batch read `selected` from it. */
export function createContext(ctx: ReviewContext, plans: readonly Plan[]): ReviewContext {
  const ids = new Set(chosen(plans).creates.map(({ show }) => show.import_id))
  return { ...ctx, shows: ctx.shows.map((show) => ({ ...show, selected: ids.has(show.import_id) })) }
}

/** Its date has passed, whether or not it took place: a package leaves its lineup and timetable as they are. */
export const isPastShow = (target: ExistingShow, now?: Date) => Boolean(target.enrichment && hasShowStarted(target.enrichment.date_time, now))

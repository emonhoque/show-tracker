// Access Management (V2.3.6, FT-0407): what an administrator changes about who has which feature, collected first and saved together, and what it means
// for the members, said before it is saved. Client-safe and without any request; public.apply_feature_changes decides.
import type { Audience, AvailableFeature } from '@/lib/feature-access'

export interface FeaturePerson { id: string; name: string; username: string | null; avatar_url: string | null; active: boolean }
export interface FeatureMember extends FeaturePerson { given_at: string }
export interface FeatureRequirement { code: string; sentence: string; passed_at: string | null; passed_by: string | null; note: string | null }
export interface FeatureAdmin {
  feature: AvailableFeature; label: string; audit_id: string; audience: Audience; selectable: boolean
  /** The feature it belongs to: whoever does not have that has no part of it. */
  part_of: AvailableFeature | null
  changed_at: string | null; changed_by: string | null
  selected: FeatureMember[]; requirements: FeatureRequirement[]
}

interface FeatureText {
  about: string
  /** What stays when it is off. */
  off: string
  /** What else stops, or goes on, while nobody or not everybody has it: its jobs, notifications, other services, and other parts of the app. */
  stops?: readonly string[]
  /** What happens when it is there again, if there is something to know. */
  again?: string
  page?: { label: string; href: string }
}
const OWN = 'What members entered is kept, and is still in their personal export.'
export const FEATURE_TEXT: Record<AvailableFeature, FeatureText> = {
  studio: {
    about: 'What members make from their shows, private to each.', off: 'Everything made in it is kept. Members can still download and delete it in Settings, Account.',
    page: { label: 'Limits, storage and deleted photos', href: '/profile/settings/admin/studio' },
  },
  journal: {
    about: 'Private cards for the shows a member went to, with their photos.', off: 'Cards and photos are kept. Members can still download and delete them in Settings, Account.',
    stops: ['The daily deletion of unused photos goes on, because members were promised it.'],
  },
  ticket_stubs: { about: 'Tickets to tear, one for each show a member went to.', off: 'Stubs are kept. Members can still download and delete them in Settings, Account.' },
  dream_festivals: { about: 'Lineups members make up, as posters.', off: 'Festivals are kept. Members can still download and delete them in Settings, Account.' },
  venue_guides: { about: 'Stations, parking and entry of a venue.', off: 'Everything written is kept, and you can go on editing it.', page: { label: 'How complete the guides are', href: '/profile/settings/admin/venues?tab=guides' } },
  corrections: {
    about: 'Members report what is wrong with a show, an artist, a venue or a group.', off: 'Corrections already sent stay open, and you can still answer them.',
    stops: ['Members no longer see "Something wrong?". Answers to earlier ones still reach them.'], page: { label: 'Corrections to answer', href: '/profile/settings/admin/corrections' },
  },
  explore: { about: 'Short guides to the app, with a badge.', off: 'Progress is kept. No badge is given.', page: { label: 'Guides and revisions', href: '/profile/settings/admin/explore' } },
  spending: { about: 'What each show cost a member, with totals.', off: OWN, stops: ['Nobody is asked for a ticket price.', 'Recap and the show page leave out amounts of tickets and other expenses.'] },
  merch: { about: 'What members bought, by artist, with photos.', off: OWN, stops: ['No photo of an item can be uploaded.', 'Recap leaves out merch.'] },
  goals: { about: 'Targets members set, like 25 shows this year.', off: OWN, again: 'Goals count from the shows a member went to, so they are up to date at once.' },
  bucket_list: {
    about: 'Artists members still want to see, with alerts.', off: OWN, stops: ['No alert is made or sent when such an artist is added to a show.'],
    again: 'Alerts begin with the next show. Nobody is told what was added meanwhile.',
  },
  top_picks: { about: 'A member’s favorite concerts, sets, festivals, artists, songs and albums on their community profile.', off: 'The choices are kept, and shown to nobody.', stops: ['Spotify is no longer asked for songs and albums to choose from.'] },
  help_me_choose: { about: 'Two at a time, to find a favorite for Top Picks.', off: 'Answers given so far are kept.' },
  set_of_the_night: { about: 'The favorite set of a past show, chosen by the members who went.', off: 'The choices are kept, and shown to nobody.' },
  recap: { about: 'A member’s year in shows, also called Replay, with pictures to save.', off: 'It is made from the shows themselves, so nothing is lost. Chosen posters are kept.' },
  passport: { about: 'The booklet with a stamp for each venue a member has been to.', off: 'It is made from the shows themselves, so nothing is lost.' },
  badges: {
    about: 'What members earn with their shows.', off: 'Badges already earned are kept.', stops: ['No badge is looked for or given to these members, and nothing tells them about one.'],
    again: 'Badges earned meanwhile are given at the next visit, announced together once.',
  },
  profile_card: { about: 'A picture of a member’s concert life to save or share.', off: 'Nothing of it is stored.' },
  concert_day: { about: 'The page for the day of a show: times, who is there, the way, a checklist.', off: 'Timetables, arrivals and checklists are kept. Managing timetables goes on.', stops: ['The Today tab is not there, and the app opens on Home on the day of a show.', 'The copy a phone keeps for a venue without a connection is empty meanwhile.'] },
  festival_mode: { about: 'The same for a festival: every stage, and the sets a member plans.', off: 'Planned sets are kept.', stops: ['No reminder of a planned set and no notice about a changed stage is made or sent.'], again: 'Reminders begin with the sets still to come.' },
  weather: { about: 'The forecast on the page of an upcoming show.', off: 'Nothing of it is stored for a member.', stops: ['The weather services are no longer asked.'] },
  calendar_feed: {
    about: 'A calendar on a member’s phone or computer that follows the shows they go to.', off: 'Every address stays valid, so nobody has to subscribe again.',
    stops: ['Calendars keep what they read last, and hear of no change until it is on again. Adding one show by hand still works.'],
  },
}

/** In which order Access Management lists them, and under which heading. A part stands inside what it belongs to. */
export const FEATURE_GROUPS: ReadonlyArray<{ title: string; features: readonly AvailableFeature[] }> = [
  { title: 'Things members make', features: ['studio'] },
  { title: 'Profile', features: ['spending', 'merch', 'goals', 'bucket_list', 'recap', 'passport', 'badges', 'top_picks', 'profile_card'] },
  { title: 'Shows', features: ['concert_day', 'set_of_the_night', 'weather', 'venue_guides', 'calendar_feed'] },
  { title: 'Whole app', features: ['corrections', 'explore'] },
]

// -- The four states ----------------------------------------------------------------------------------------------

/** What an administrator chooses. "Preview" is off for every member, and on for this administrator, on all their devices. */
export type Choice = 'off' | 'preview' | 'selected' | 'everyone'
export const CHOICES = ['off', 'preview', 'selected', 'everyone'] as const satisfies readonly Choice[]
export const CHOICE_LABEL: Record<Choice, string> = { off: 'Off', preview: 'Preview for me', selected: 'Selected members', everyone: 'Everyone' }
export const audienceOf = (choice: Choice): Audience => (choice === 'off' || choice === 'preview' ? 'nobody' : choice)
export const choiceOf = (audience: Audience, preview: boolean): Choice => (audience === 'nobody' ? (preview ? 'preview' : 'off') : audience)

/** What is not saved yet, for one feature. */
export interface Staged { choice?: Choice; add: readonly FeaturePerson[]; remove: readonly string[] }
export type Draft = Partial<Record<AvailableFeature, Staged>>
export interface FeaturesNow { features: readonly FeatureAdmin[]; previews: readonly AvailableFeature[]; members: number }

const find = (now: FeaturesNow, id: AvailableFeature | null) => now.features.find(({ feature }) => feature === id) ?? null
const NOTHING: Staged = { add: [], remove: [] }
export const stagedOf = (draft: Draft, id: AvailableFeature): Staged => draft[id] ?? NOTHING
export const chosen = (now: FeaturesNow, draft: Draft, feature: FeatureAdmin): Choice => stagedOf(draft, feature.feature).choice ?? choiceOf(feature.audience, now.previews.includes(feature.feature))
/** The list as it will be. */
export const listed = (draft: Draft, feature: FeatureAdmin): FeaturePerson[] => {
  const { add, remove } = stagedOf(draft, feature.feature)
  return [...feature.selected.filter(({ id }) => !remove.includes(id)), ...add]
}

/** The draft with one feature changed; what is back to how it was is no change any more. */
export function stage(now: FeaturesNow, draft: Draft, id: AvailableFeature, change: Partial<Staged>): Draft {
  const feature = find(now, id)
  if (!feature) return draft
  const next = { ...stagedOf(draft, id), ...change }
  if (next.choice === choiceOf(feature.audience, now.previews.includes(id))) delete next.choice
  const rest = { ...draft }
  delete rest[id]
  let staged: Draft = next.choice || next.add.length || next.remove.length ? { ...rest, [id]: next } : rest
  // A part is seen inside what it belongs to: its preview needs that one's, unless it is on for everyone.
  const whole = find(now, feature.part_of)
  if (change.choice === 'preview' && whole && chosen(now, staged, whole) === 'off') staged = stage(now, staged, whole.feature, { choice: 'preview' })
  return staged
}
export function stageMember(now: FeaturesNow, draft: Draft, id: AvailableFeature, person: FeaturePerson, given: boolean): Draft {
  const { add, remove } = stagedOf(draft, id), had = find(now, id)?.selected.some((member) => member.id === person.id) ?? false
  const without = add.filter((one) => one.id !== person.id), others = remove.filter((one) => one !== person.id)
  return stage(now, draft, id, given ? { add: had ? without : [...without, person], remove: others } : { add: without, remove: had ? [...others, person.id] : others })
}

/** A draft made on an earlier state, on the newest one: what somebody else did meanwhile is no change of this draft any more. */
export function carryOver(draft: Draft, now: FeaturesNow): Draft {
  return (Object.keys(draft) as AvailableFeature[]).reduce<Draft>((next, id) => {
    const { choice, add, remove } = stagedOf(draft, id), had = new Set(find(now, id)?.selected.map((member) => member.id))
    return stage(now, next, id, { ...(choice && { choice }), add: add.filter((person) => !had.has(person.id)), remove: remove.filter((person) => had.has(person)) })
  }, {})
}

/** Why a draft cannot be saved as it is; null when it can. */
export function problem(now: FeaturesNow, draft: Draft): string | null {
  for (const feature of now.features) {
    const choice = chosen(now, draft, feature)
    if (!draft[feature.feature]) continue
    if (choice === 'selected' && !listed(draft, feature).length) return `${feature.label}: add at least one member, or choose Off.`
    const open = openChecks(feature)
    if (audienceOf(choice) !== 'nobody' && audienceOf(choice) !== feature.audience && open.length) return `${feature.label}: ${open.map(({ code }) => code).join(', ')} must have passed first.`
  }
  return null
}

/** What is sent: everything at once, for the database to take all of it or nothing. "preview" is about the administrator who sends it. */
export function requestOf(now: FeaturesNow, draft: Draft, revision: string) {
  const changes: { feature: AvailableFeature; audience?: Audience; add?: string[]; remove?: string[]; preview?: boolean }[] = []
  for (const feature of now.features) {
    const { choice, add, remove } = stagedOf(draft, feature.feature)
    const audience = choice && audienceOf(choice) !== feature.audience ? audienceOf(choice) : undefined
    const preview = choice && (choice === 'preview') !== now.previews.includes(feature.feature) ? choice === 'preview' : undefined
    if (audience || add.length || remove.length || preview !== undefined) changes.push({ feature: feature.feature, ...(audience && { audience }), ...(add.length && { add: add.map(({ id }) => id) }), ...(remove.length && { remove: [...remove] }), ...(preview !== undefined && { preview }) })
  }
  return { change: 'features' as const, revision, changes }
}

// -- What it means, before it is saved ----------------------------------------------------------------------------

export const openChecks = (feature: Pick<FeatureAdmin, 'requirements'>) => feature.requirements.filter((check) => !check.passed_at)
const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`
export const membersCount = (n: number) => count(n, 'member')

/** "Mara, Theo and Ines"; from the seventh on a number. */
export function names(list: readonly string[]): string {
  if (list.length <= 1) return list[0] ?? 'Nobody'
  if (list.length > 6) return `${list.slice(0, 5).join(', ')} and ${list.length - 5} more`
  return `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`
}

/** Who has a feature: every active member, or these by name. */
type Holders = 'everyone' | ReadonlyMap<string, string>
const NOBODY: Holders = new Map()
const both = (one: Holders, other: Holders): Holders => one === 'everyone' ? other : other === 'everyone' ? one : new Map([...one].filter(([id]) => other.has(id)))
function holders(now: FeaturesNow, draft: Draft, feature: FeatureAdmin): Holders {
  const audience = audienceOf(chosen(now, draft, feature))
  const own: Holders = audience === 'everyone' ? 'everyone' : audience === 'nobody' ? NOBODY : new Map(listed(draft, feature).filter(({ active }) => active).map(({ id, name }) => [id, name]))
  const whole = find(now, feature.part_of)
  return whole ? both(own, holders(now, draft, whole)) : own
}
const size = (held: Holders, members: number) => (held === 'everyone' ? members : held.size)
/** How many active members have a feature. */
export const reach = (now: FeaturesNow, draft: Draft, feature: FeatureAdmin) => size(holders(now, draft, feature), now.members)

/** Who has it in `from` and not in `to`, as a sentence. The verb for one member, and for several. */
function moved(from: Holders, to: Holders, members: number, one: string, many: string): string | null {
  if (to === 'everyone') return null
  if (from !== 'everyone') {
    const gone = [...from].filter(([id]) => !to.has(id)).map(([, name]) => name)
    return gone.length ? `${names(gone)} ${gone.length === 1 ? one : many} it.` : null
  }
  if (members <= to.size) return null
  if (to.size) return `Every member except ${names([...to.values()])} ${one} it.`
  return members === 1 ? `1 member ${one} it.` : `All ${membersCount(members)} ${many} it.`
}

export interface Effect {
  feature: AvailableFeature; label: string
  /** Null for a part that only follows what it belongs to. */
  from: string | null; to: string | null
  /** Who gets it and who loses it, or that nobody does. */
  who: string[]
  /** Put on or taken off the list. */
  list: string[]
  parts: { label: string; text: string }[]
  /** Jobs, notifications, other services and other parts of the app. */
  means: string[]
  keeps: string | null
  loses: boolean
}

const stateWords = (now: FeaturesNow, draft: Draft, feature: FeatureAdmin) => {
  const choice = chosen(now, draft, feature), list = listed(draft, feature).length
  return choice === 'selected' ? `${CHOICE_LABEL.selected} (${list})` : CHOICE_LABEL[choice]
}

/** Every changed feature with what it does to the members and to what runs behind it, in the order of the page. */
export function effects(now: FeaturesNow, draft: Draft): Effect[] {
  const order = FEATURE_GROUPS.flatMap(({ features }) => features.flatMap((id) => [id, ...now.features.filter(({ part_of }) => part_of === id).map(({ feature }) => feature)]))
  return order.flatMap((id): Effect[] => {
    const feature = find(now, id)
    if (!feature || !draft[id]) return []
    const before = holders(now, {}, feature), after = holders(now, draft, feature), whole = find(now, feature.part_of), text = FEATURE_TEXT[id]
    const loses = moved(before, after, now.members, 'loses', 'lose'), gains = moved(after, before, now.members, 'gets', 'get')
    const choice = chosen(now, draft, feature), was = chosen(now, {}, feature), staged = stagedOf(draft, id)
    const who = [...(loses ? [loses] : []), ...(gains ? [gains] : [])]
    if (!who.length) who.push(whole && audienceOf(choice) !== 'nobody' && size(after, now.members) === 0 ? `Nobody has it yet: ${size(holders(now, draft, whole), now.members) === 0 ? `${whole.label} is off for members` : `nobody chosen has ${whole.label}`}.` : 'Nothing changes for members.')
    if (choice === 'preview') who.push('You alone see it, on every device you are signed in on.')
    else if (was === 'preview' && choice === 'off') who.push('You no longer see it either.')
    const parts = now.features.filter(({ part_of }) => part_of === id).flatMap((part) => {
      const had = holders(now, {}, part), has = holders(now, draft, part), partLoses = moved(had, has, now.members, 'loses', 'lose'), partGains = moved(has, had, now.members, 'gets', 'get')
      const own = draft[part.feature] ? 'Changed below.' : `Its own setting stays: ${stateWords(now, draft, part)}.`
      return partLoses || partGains || choice === 'preview' ? [{ label: part.label, text: [partLoses, partGains, own].filter(Boolean).join(' ') }] : []
    })
    const suspended = staged.add.filter(({ active }) => !active)
    return [{
      feature: id, label: feature.label, loses: loses !== null,
      from: staged.choice || staged.add.length || staged.remove.length ? stateWords(now, {}, feature) : null, to: stateWords(now, draft, feature),
      who, parts,
      list: [
        ...(staged.add.length ? [`On the list: ${names(staged.add.map(({ name }) => name))}.`] : []),
        ...(staged.remove.length ? [`Off the list: ${names(feature.selected.filter((member) => staged.remove.includes(member.id)).map(({ name }) => name))}.`] : []),
        ...(suspended.length ? [`${names(suspended.map(({ name }) => name))}: suspended, so it has no effect.`] : []),
      ],
      means: [...(loses ? [...(text.stops ?? []), ...partMeans(now, draft, id, 'stops')] : []), ...(gains && text.again ? [text.again] : []), ...(gains ? partMeans(now, draft, id, 'again') : [])],
      keeps: loses ? text.off : null,
    }]
  })
}

/** What stops, or begins again, in the parts that follow without a change of their own. */
const partMeans = (now: FeaturesNow, draft: Draft, id: AvailableFeature, which: 'stops' | 'again'): string[] => now.features.filter(({ feature, part_of }) => part_of === id && !draft[feature]).flatMap((part) => {
  const had = holders(now, {}, part), has = holders(now, draft, part), text = FEATURE_TEXT[part.feature][which]
  const touched = which === 'stops' ? moved(had, has, now.members, 'x', 'x') : moved(has, had, now.members, 'x', 'x')
  return touched && text ? (Array.isArray(text) ? text : [text]).map((line: string) => `${part.label}: ${line}`) : []
})

/** One line under a feature: who has it now. */
export function reachText(now: FeaturesNow, draft: Draft, feature: FeatureAdmin): string {
  const n = reach(now, draft, feature), whole = find(now, feature.part_of)
  if (audienceOf(chosen(now, draft, feature)) !== 'nobody' && whole && n === 0) return size(holders(now, draft, whole), now.members) === 0 ? `Nobody has it, because ${whole.label} is off for members.` : `Nobody has it, because nobody chosen has ${whole.label}.`
  return n === 0 ? 'No member has it.' : n === now.members && n > 1 ? `All ${membersCount(n)} have it.` : `${membersCount(n)} ${n === 1 ? 'has' : 'have'} it.`
}

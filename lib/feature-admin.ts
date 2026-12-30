// Access Management (V2.3.6, FT-0407): what an administrator changes about who has which feature, collected first and saved together, and what it means
// for the members, said before it is saved. Client-safe and without any request; public.apply_feature_changes decides.
import type { Audience, AvailableFeature } from '@/lib/feature-access'

export interface FeaturePerson { id: string; name: string; username: string | null; avatar_url: string | null; active: boolean }
export interface FeatureMember extends FeaturePerson { given_at: string }
export interface FeatureAdmin {
  feature: AvailableFeature; label: string; audit_id: string; audience: Audience; selectable: boolean
  /** The feature it belongs to: whoever does not have that has no part of it. */
  part_of: AvailableFeature | null
  changed_at: string | null; changed_by: string | null
  selected: FeatureMember[]
}

interface FeatureText {
  about: string
  /** What stays when it is off. */
  kept: string
  /** What else stops, or continues, for whoever does not have it: its jobs, notifications, other services and other parts of the app. */
  stops?: readonly string[]
  /** What to know when it is available again. */
  again?: string
  page?: { label: string; href: string }
}
const ENTRIES = 'Entries are kept and stay in personal exports.'
const DOWNLOAD = 'Members can still download or delete them in Settings.'
export const FEATURE_TEXT: Record<AvailableFeature, FeatureText> = {
  studio: { about: 'Private keepsakes members create from their shows.', kept: 'Creations are kept. Members can still download or delete them in Settings.', page: { label: 'Studio settings', href: '/profile/settings/admin/studio' } },
  journal: { about: 'Private cards with photos and notes for each show attended.', kept: `Cards and photos are kept. ${DOWNLOAD}`, stops: ['Scheduled cleanup of unused photos continues.'] },
  ticket_stubs: { about: 'A collectible stub for each show attended.', kept: `Stubs are kept. ${DOWNLOAD}` },
  dream_festivals: { about: 'Festival lineups and posters members design.', kept: `Festivals are kept. ${DOWNLOAD}` },
  concert_day: {
    about: 'Set times, attendees, directions and a checklist for the day of a show.', kept: 'Timetables, arrivals and checklists are kept. Timetables can still be managed.',
    stops: ['The Today tab is hidden, and the app opens on Home.', 'Offline copies are cleared until it returns.'],
  },
  festival_mode: { about: 'Stages and personal set planning for festivals.', kept: 'Planned sets are kept.', stops: ['Set reminders and stage-change alerts stop.'], again: 'Reminders resume with upcoming sets.' },
  set_of_the_night: { about: 'The favorite set of a past show, picked by attendees.', kept: 'Picks are kept but hidden.' },
  weather: { about: 'The forecast on upcoming show pages.', kept: 'No member data is stored.', stops: ['Forecast requests stop.'] },
  venue_guides: { about: 'Transit, parking and entry information for venues.', kept: 'Guides are kept and remain editable.', page: { label: 'Guide completeness', href: '/profile/settings/admin/venues?tab=guides' } },
  calendar_feed: { about: 'A subscribable calendar of each member’s shows.', kept: 'Feed addresses stay valid, so no one has to subscribe again. Adding a single show by hand still works.', stops: ['Subscribed calendars stop updating.'] },
  spending: { about: 'Ticket and expense tracking with totals.', kept: ENTRIES, stops: ['Ticket price prompts stop.', 'Recap and show pages hide amounts.'] },
  merch: { about: 'A merch collection by artist, with photos.', kept: ENTRIES, stops: ['Merch photo uploads stop.', 'Recap hides merch.'] },
  goals: { about: 'Personal targets, such as 25 shows a year.', kept: ENTRIES, again: 'Goals count from attendance, so they are up to date immediately.' },
  bucket_list: { about: 'Artists to see, with alerts for new shows.', kept: ENTRIES, stops: ['Bucket list alerts stop.'], again: 'Alerts resume with the next new show. Missed ones are not sent.' },
  recap: { about: 'A year in shows, also called Replay, with images to share.', kept: 'Built from attendance, so nothing is lost. Poster choices are kept.' },
  passport: { about: 'A stamp for each venue visited.', kept: 'Built from attendance, so nothing is lost.' },
  badges: { about: 'Achievements earned from attendance.', kept: 'Earned badges are kept.', stops: ['No badges are awarded or announced.'], again: 'Missed badges are awarded at the next visit.' },
  top_picks: { about: 'Favorite shows, artists and music on the community profile.', kept: 'Picks are kept but hidden.', stops: ['Spotify search for picks stops.'] },
  help_me_choose: { about: 'Side-by-side comparisons for finding favorites.', kept: 'Answers are kept.' },
  profile_card: { about: 'A shareable image of a member’s concert history.', kept: 'No member data is stored.' },
  corrections: {
    about: 'Members can suggest corrections to shows, artists, venues and groups.', kept: 'Pending corrections stay in the queue and can still be reviewed.',
    stops: ['“Suggest a correction” is hidden. Members still hear about corrections they already sent.'], page: { label: 'Corrections queue', href: '/profile/settings/admin/corrections' },
  },
  explore: { about: 'Short guides to the app, with a badge.', kept: 'Progress is kept.', stops: ['Its badge is not awarded.'], page: { label: 'Guides', href: '/profile/settings/admin/explore' } },
}

/** The groups of Access Management, in its two columns. A part stands under what it belongs to. */
export const FEATURE_GROUPS: ReadonlyArray<{ title: string; column: 1 | 2; features: readonly AvailableFeature[] }> = [
  { title: 'Creative', column: 1, features: ['studio'] },
  { title: 'Shows', column: 1, features: ['concert_day', 'set_of_the_night', 'weather', 'venue_guides', 'calendar_feed'] },
  { title: 'Profile', column: 2, features: ['spending', 'merch', 'goals', 'bucket_list', 'recap', 'passport', 'badges', 'top_picks', 'profile_card'] },
  { title: 'General', column: 2, features: ['corrections', 'explore'] },
]

// -- The four states ----------------------------------------------------------------------------------------------

/** What an administrator chooses. "Preview" is off for every member, and on for this administrator, on all their devices. */
export type Choice = 'off' | 'preview' | 'selected' | 'everyone'
export const CHOICES = ['off', 'preview', 'selected', 'everyone'] as const satisfies readonly Choice[]
export const CHOICE_LABEL: Record<Choice, string> = { off: 'Off', preview: 'Preview for me', selected: 'Selected members', everyone: 'Everyone' }
export const CHOICE_TEXT: Record<Choice, string> = { off: 'Hidden from all members', preview: 'Only you can see it, on all your devices', selected: 'Only the members you choose', everyone: 'All members' }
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

/** The draft with one feature changed; what is back to how it was is no change any more. The list is only edited while the feature is for selected members. */
export function stage(now: FeaturesNow, draft: Draft, id: AvailableFeature, change: Partial<Staged>): Draft {
  const feature = find(now, id)
  if (!feature) return draft
  const next = { ...stagedOf(draft, id), ...change }
  const choice = next.choice ?? choiceOf(feature.audience, now.previews.includes(id))
  if (choice === choiceOf(feature.audience, now.previews.includes(id))) delete next.choice
  if (choice !== 'selected') { next.add = []; next.remove = [] }
  const rest = { ...draft }
  delete rest[id]
  let staged: Draft = next.choice || next.add.length || next.remove.length ? { ...rest, [id]: next } : rest
  // A part is seen inside what it belongs to: its preview needs that one's, unless it is on for everyone.
  const whole = find(now, feature.part_of)
  if (change.choice === 'preview' && whole && chosen(now, staged, whole) === 'off') staged = stage(now, staged, whole.feature, { choice: 'preview' })
  return staged
}
/** The members a feature is for, as a whole list. What changes against the saved one is worked out here. */
export function stageMembers(now: FeaturesNow, draft: Draft, id: AvailableFeature, people: readonly FeaturePerson[]): Draft {
  const had = find(now, id)?.selected ?? []
  return stage(now, draft, id, { choice: 'selected', add: people.filter((person) => !had.some((member) => member.id === person.id)), remove: had.filter((member) => !people.some((person) => person.id === member.id)).map((member) => member.id) })
}

/** A draft made on an earlier state, on the newest one: what somebody else did meanwhile is no change of this draft any more. */
export function carryOver(draft: Draft, now: FeaturesNow): Draft {
  return (Object.keys(draft) as AvailableFeature[]).reduce<Draft>((next, id) => {
    const { choice, add, remove } = stagedOf(draft, id), had = new Set(find(now, id)?.selected.map((member) => member.id))
    // A change of the list alone was made while the feature was for selected members, and stays that.
    const wanted = choice ?? (add.length || remove.length ? 'selected' : undefined)
    return stage(now, next, id, { ...(wanted && { choice: wanted }), add: add.filter((person) => !had.has(person.id)), remove: remove.filter((person) => had.has(person)) })
  }, {})
}

/** Why a draft cannot be saved as it is; null when it can. */
export function problem(now: FeaturesNow, draft: Draft): string | null {
  for (const feature of now.features) {
    if (draft[feature.feature] && chosen(now, draft, feature) === 'selected' && !listed(draft, feature).length) return `Select at least one member for ${feature.label}, or turn it off.`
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

const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`
export const membersCount = (n: number) => count(n, 'member')

/** "Mara, Theo and Ines"; from the seventh on a number. */
export function names(list: readonly string[]): string {
  if (list.length <= 1) return list[0] ?? 'No one'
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

/** The setting in words. */
export function stateText(now: FeaturesNow, draft: Draft, feature: FeatureAdmin): string {
  const choice = chosen(now, draft, feature)
  return choice === 'selected' ? `Selected (${listed(draft, feature).length.toLocaleString('en-US')})` : CHOICE_LABEL[choice]
}

/** What keeps a feature from reaching the members its own setting names; null when nothing does. */
export function limitText(now: FeaturesNow, draft: Draft, feature: FeatureAdmin): string | null {
  const whole = find(now, feature.part_of)
  if (!whole) {
    // Studio is a page of its parts: with none of them it is not shown.
    const parts = now.features.filter(({ part_of }) => part_of === feature.feature)
    return feature.feature === 'studio' && reach(now, draft, feature) > 0 && parts.length > 0 && parts.every((part) => reach(now, draft, part) === 0) ? 'Hidden while none of its features are available' : null
  }
  const choice = chosen(now, draft, feature), above = chosen(now, draft, whole)
  if (choice === 'off' || above === 'everyone') return null
  if (above === 'off') return `Unavailable while ${whole.label} is off`
  if (choice === 'preview') return null
  if (above === 'preview') return `Unavailable to members while ${whole.label} is in preview`
  const own = choice === 'everyone' ? now.members : listed(draft, feature).filter(({ active }) => active).length, has = reach(now, draft, feature)
  return has === own ? null : has === 0 ? `No selected member has ${whole.label}` : `Limited to members with ${whole.label}`
}

/** Whether one member has a feature as it is saved, or why not. */
export function accessOf(now: FeaturesNow, feature: FeatureAdmin, person: string): string | null {
  const own = feature.audience === 'everyone' || (feature.audience === 'selected' && feature.selected.some(({ id }) => id === person))
  const whole = find(now, feature.part_of)
  if (!own) return feature.audience === 'selected' ? 'Not selected' : now.previews.includes(feature.feature) ? 'In preview' : 'Off for everyone'
  return whole && accessOf(now, whole, person) !== null ? `No access to ${whole.label}` : null
}

/** Who has it in `from` and not in `to`, and whether that is one member. */
function movedWho(from: Holders, to: Holders, members: number): { who: string; one: boolean } | null {
  if (to === 'everyone') return null
  if (from !== 'everyone') {
    const gone = [...from].filter(([id]) => !to.has(id)).map(([, name]) => name)
    return gone.length ? { who: names(gone), one: gone.length === 1 } : null
  }
  if (members <= to.size) return null
  if (to.size) return { who: `all members except ${names([...to.values()])}`, one: false }
  return { who: members === 1 ? '1 member' : `all ${membersCount(members)}`, one: members === 1 }
}
/** The same as a sentence. The verb for one member, and for several. */
function moved(from: Holders, to: Holders, members: number, one: string, many: string): string | null {
  const gone = movedWho(from, to, members)
  return gone && `${gone.who.charAt(0).toUpperCase()}${gone.who.slice(1)} ${gone.one ? one : many} access.`
}

export interface Effect {
  feature: AvailableFeature; label: string
  from: string; to: string
  /** Who gets it and who loses it, or that nobody does. */
  who: string
  /** Its parts, what stops and what resumes behind it. */
  also: string[]
}

/** Every changed feature with what it does to the members and to what runs behind it, in the order of the page. */
export function effects(now: FeaturesNow, draft: Draft): Effect[] {
  const order = FEATURE_GROUPS.flatMap(({ features }) => features.flatMap((id) => [id, ...now.features.filter(({ part_of }) => part_of === id).map(({ feature }) => feature)]))
  return order.flatMap((id): Effect[] => {
    const feature = find(now, id)
    if (!feature || !draft[id]) return []
    const before = holders(now, {}, feature), after = holders(now, draft, feature), choice = chosen(now, draft, feature), was = chosen(now, {}, feature)
    const loses = moved(before, after, now.members, 'loses', 'lose'), gains = moved(after, before, now.members, 'gets', 'get'), left = size(after, now.members)
    const limit = limitText(now, draft, feature)
    // The administrator's own preview ends with every other setting, and with it what is seen inside it.
    const inside = now.features.filter((part) => part.part_of === id && !draft[part.feature] && now.previews.includes(part.feature)).map(({ label }) => label)
    const ended = was !== 'preview' || choice === 'everyone' || choice === 'preview' ? []
      : choice === 'selected' && inside.length ? [`Your preview ends. You can preview ${names(inside)} only while you are selected.`]
        : [`Your preview ends${inside.length ? `, also of ${names(inside)}` : ''}.`]
    // A part is seen only together with the feature it belongs to, in a preview too.
    const whole = find(now, feature.part_of), around = whole && chosen(now, draft, whole)
    const who = [
      ...(loses ? [choice === 'preview' ? `${before === 'everyone' ? 'All other members lose access.' : loses}${around === 'off' ? '' : ` You keep it as a preview${around === 'selected' ? `, but only while you are selected for ${whole!.label}` : ''}.`}` : loses] : []), ...(gains ? [gains] : []),
      ...ended,
    ]
    if (!who.length) who.push(choice === 'preview' && around !== 'off' ? (around === 'selected' ? `Only you can see it, and only while you are selected for ${whole!.label}.` : 'Only you can see it.') : limit ? `No effect yet. ${limit}.` : 'No change for members.')
    const follow = now.features.filter((part) => part.part_of === id && !draft[part.feature])
      .map((part) => ({ part, had: holders(now, {}, part), has: holders(now, draft, part) }))
      .map(({ part, had, has }) => ({ part, loses: movedWho(had, has, now.members)?.who, gains: movedWho(has, had, now.members)?.who }))
    // Its parts by who is concerned: the same members as above are not named again.
    const parts = (way: 'loses' | 'gains', own: string | undefined) => [...new Set(follow.flatMap((one) => one[way] ?? []))]
      .map((people) => `Also ${way === 'gains' ? 'gives access to' : 'removes access to'} ${names(follow.filter((one) => one[way] === people).map(({ part }) => part.label))}${people === own ? '' : ` (${people})`}.`)
    const gone = parts('loses', movedWho(before, after, now.members)?.who), given = parts('gains', movedWho(after, before, now.members)?.who)
    const text = (one: AvailableFeature, which: 'stops' | 'again') => [FEATURE_TEXT[one][which] ?? []].flat()
    const stops = [...(loses ? text(id, 'stops') : []), ...follow.flatMap((one) => (one.loses ? text(one.part.feature, 'stops') : []))]
    return [{
      feature: id, label: feature.label, from: stateText(now, {}, feature), to: stateText(now, draft, feature), who: who.join(' '),
      also: [
        ...given,
        ...(gone.length ? [`${gone.join(' ')} ${follow.filter((one) => one.loses).length === 1 ? 'Its setting is' : 'Their settings are'} kept.`] : []),
        ...(stops.length ? [`${left > 0 ? 'For members who lose access: ' : ''}${stops.join(' ')}`] : []),
        ...[...(gains ? text(id, 'again') : []), ...follow.flatMap((one) => (one.gains ? text(one.part.feature, 'again') : []))],
      ],
    }]
  })
}

/** Who has a feature in effect, whatever its own setting says. */
export function reachText(now: FeaturesNow, draft: Draft, feature: FeatureAdmin): string {
  const n = reach(now, draft, feature)
  return n > 0 ? (n === now.members && n > 1 ? `All ${membersCount(n)}` : `${n.toLocaleString('en-US')} of ${membersCount(now.members)}`) : chosen(now, draft, feature) === 'preview' ? 'Only you' : 'No members'
}

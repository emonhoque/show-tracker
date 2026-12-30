// V2.3.6 (FT-0407, DEC-1019): who has a feature that a full administrator makes available. Client-safe. The database decides (private.feature_open,
// public.my_features); a member's own choice to hide a feature is another matter (lib/features.ts).

export const AVAILABLE_FEATURES = ['studio', 'journal', 'ticket_stubs', 'dream_festivals', 'venue_guides', 'explore'] as const
export type AvailableFeature = (typeof AVAILABLE_FEATURES)[number]
export const AUDIENCES = ['nobody', 'selected', 'everyone'] as const
export type Audience = (typeof AUDIENCES)[number]
/** on: the member has it. preview: a full administrator who asked for it in this browser. */
export type FeatureState = 'on' | 'preview' | 'off'
export type FeatureStates = Readonly<Record<AvailableFeature, FeatureState>>

/** What Studio is made of, each with its own audience. The database gives nobody a part who does not have Studio. */
export const STUDIO_PARTS = ['journal', 'ticket_stubs', 'dream_festivals'] as const satisfies readonly AvailableFeature[]
export type StudioPart = (typeof STUDIO_PARTS)[number]

export const ALL_OFF: FeatureStates = { studio: 'off', journal: 'off', ticket_stubs: 'off', dream_festivals: 'off', venue_guides: 'off', explore: 'off' }

/** The answer of public.my_features. What is missing or not understood is off, so that nothing appears by accident. */
export function featureStatesOf(value: unknown): FeatureStates {
  if (!value || typeof value !== 'object') return ALL_OFF
  const states = Object.fromEntries(AVAILABLE_FEATURES.map((feature) => {
    const state = (value as Record<string, unknown>)[feature]
    return [feature, state === 'on' || state === 'preview' ? state : 'off']
  })) as unknown as FeatureStates
  // A Studio with nothing in it is no page.
  return STUDIO_PARTS.every((part) => states[part] === 'off') ? { ...states, studio: 'off' } : states
}

// -- For Access Management ----------------------------------------------------------------------------------------

export interface FeatureMember { id: string; name: string; username: string | null; avatar_url: string | null; active: boolean; given_at: string }
export interface FeatureRequirement { code: string; sentence: string; passed_at: string | null; passed_by: string | null; note: string | null }
export interface FeatureAdmin {
  feature: AvailableFeature; label: string; audit_id: string; audience: Audience; selectable: boolean
  /** The feature it belongs to: whoever does not have that has no part of it. */
  part_of: AvailableFeature | null
  changed_at: string | null; changed_by: string | null
  selected: FeatureMember[]; requirements: FeatureRequirement[]
}

export const FEATURE_TEXT: Record<AvailableFeature, { about: string; /** What members get: "24 members get …". */ gives: string; /** What stays when it is off. */ off: string; page?: { label: string; href: string } }> = {
  studio: {
    about: 'What members make from their shows, private to each. Its parts have switches of their own.', gives: 'Studio in their Profile', off: 'Everything made in it is kept. Members can still download and delete it in Settings, Account.',
    page: { label: 'Limits, storage and deleted photos', href: '/profile/settings/admin/studio' },
  },
  journal: { about: 'Private cards for the shows a member went to, with their photos.', gives: 'Journal cards in Studio', off: 'Cards and photos are kept. Members can still download and delete them in Settings, Account.' },
  ticket_stubs: { about: 'Tickets to tear, one for each show a member went to.', gives: 'ticket stubs in Studio', off: 'Stubs are kept. Members can still download and delete them in Settings, Account.' },
  dream_festivals: { about: 'Lineups members make up, as posters.', gives: 'dream festivals in Studio', off: 'Festivals are kept. Members can still download and delete them in Settings, Account.' },
  venue_guides: {
    about: 'Stations, parking and entry of a venue.', gives: 'the guide of every venue that has one', off: 'Everything written is kept, and you can go on editing it.',
    page: { label: 'How complete the guides are', href: '/profile/settings/admin/venues?tab=guides' },
  },
  explore: { about: 'Short guides to the app, with a badge.', gives: 'Explore Show Tracker in the menu', off: 'Progress is kept. No badge is given.', page: { label: 'Guides and revisions', href: '/profile/settings/admin/explore' } },
}

export const openChecks = (feature: Pick<FeatureAdmin, 'requirements'>) => feature.requirements.filter((check) => !check.passed_at)
const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`
export const membersCount = (n: number) => count(n, 'member')
/** "1 member gets", "24 members get". */
const doing = (n: number, one: string, many: string) => `${membersCount(n)} ${n === 1 ? one : many}`

/** The state in words, never by colour alone. */
export function audienceText({ audience, selected, requirements, part_of }: Pick<FeatureAdmin, 'audience' | 'selected' | 'requirements' | 'part_of'>): string {
  if (audience === 'everyone') return part_of ? 'Everyone with Studio' : 'Everyone'
  if (audience === 'selected') return selected.length ? count(selected.length, 'selected member') : 'Selected members, nobody chosen'
  const open = openChecks({ requirements }).length
  return open ? `Off for members, ${count(open, 'check')} open` : 'Off for members'
}

/** How many active members have it with this audience: a part only those who also have what it belongs to. */
export function reach(feature: FeatureAdmin, audience: Audience, whole: FeatureAdmin | null, members: number): number {
  const listed = (one: FeatureAdmin) => new Set(one.selected.filter((member) => member.active).map(({ id }) => id))
  if (audience === 'nobody' || whole?.audience === 'nobody') return 0
  if (audience === 'everyone') return whole?.audience === 'selected' ? listed(whole).size : members
  const list = listed(feature)
  return whole?.audience === 'selected' ? [...listed(whole)].filter((id) => list.has(id)).length : list.size
}

export interface AudienceChange { title: string; text: string; confirm: string }
/** What a change of the audience does, said before it is made. `whole`: what the feature is a part of. */
export function audienceChange(feature: FeatureAdmin, to: Audience, members: number, whole: FeatureAdmin | null = null): AudienceChange {
  const { label, selected, audience } = feature, text = FEATURE_TEXT[feature.feature], will = reach(feature, to, whole, members), had = reach(feature, audience, whole, members)
  if (to === 'nobody') return { title: `Turn off ${label}?`, text: `${had ? `${doing(had, 'loses', 'lose')} it with their next page.` : 'No member has it now.'} ${text.off}`, confirm: 'Turn off' }
  const nobodyYet = whole && whole.audience === 'nobody' ? `${whole.label} is off for members, so nobody gets it yet.` : null
  if (to === 'everyone') {
    const hide = feature.feature === 'venue_guides' || feature.feature === 'explore' || whole ? '' : 'Each can hide it.'
    return { title: `Turn on ${label} for everyone${whole ? ` with ${whole.label}` : ''}?`, text: nobodyYet ?? `${doing(will, 'gets', 'get')} ${text.gives} with their next page. ${hide}`.trim(), confirm: will ? `Turn on for ${membersCount(will)}` : 'Turn on' }
  }
  const lose = audience === 'everyone' ? had - will : 0, without = whole && whole.audience === 'selected' ? selected.filter((member) => member.active).length - will : 0
  return {
    title: `Turn on ${label} for selected members?`,
    text: nobodyYet ?? `${names(selected.map((member) => member.name))} ${selected.length === 1 ? 'gets' : 'get'} ${text.gives}.${without > 0 ? ` ${doing(without, 'does', 'do')} not have ${whole!.label}, so it has no effect for them.` : ''}${lose > 0 ? ` The other ${doing(lose, 'loses', 'lose')} it. Nothing is deleted.` : ''}`,
    confirm: whole ? (will ? `Turn on for ${membersCount(will)}` : 'Turn on') : `Turn on for ${membersCount(selected.length)}`,
  }
}

/** "Mara, Theo and Ines"; from the sixth on a number. */
export function names(list: readonly string[]): string {
  if (list.length <= 1) return list[0] ?? 'Nobody'
  if (list.length > 6) return `${list.slice(0, 5).join(', ')} and ${list.length - 5} more`
  return `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`
}

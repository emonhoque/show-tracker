// V2.3.6 (FT-0407, DEC-1019): who has a feature that a full administrator makes available. Client-safe. The database decides (private.feature_open,
// public.my_features); a member's own choice to hide a feature is another matter (lib/features.ts).

export const AVAILABLE_FEATURES = ['journal', 'studio', 'venue_guides', 'explore'] as const
export type AvailableFeature = (typeof AVAILABLE_FEATURES)[number]
export const AUDIENCES = ['nobody', 'selected', 'everyone'] as const
export type Audience = (typeof AUDIENCES)[number]
/** on: the member has it. preview: a full administrator who asked for it in this browser. */
export type FeatureState = 'on' | 'preview' | 'off'
export type FeatureStates = Readonly<Record<AvailableFeature, FeatureState>>

export const ALL_OFF: FeatureStates = { journal: 'off', studio: 'off', venue_guides: 'off', explore: 'off' }

/** The answer of public.my_features. What is missing or not understood is off, so that nothing appears by accident. */
export function featureStatesOf(value: unknown): FeatureStates {
  if (!value || typeof value !== 'object') return ALL_OFF
  return Object.fromEntries(AVAILABLE_FEATURES.map((feature) => {
    const state = (value as Record<string, unknown>)[feature]
    return [feature, state === 'on' || state === 'preview' ? state : 'off']
  })) as unknown as FeatureStates
}

// -- For Access Management ----------------------------------------------------------------------------------------

export interface FeatureMember { id: string; name: string; username: string | null; avatar_url: string | null; active: boolean; given_at: string }
export interface FeatureRequirement { code: string; sentence: string; passed_at: string | null; passed_by: string | null; note: string | null }
export interface FeatureAdmin {
  feature: AvailableFeature; label: string; audit_id: string; audience: Audience; selectable: boolean
  changed_at: string | null; changed_by: string | null
  selected: FeatureMember[]; requirements: FeatureRequirement[]
}

export const FEATURE_TEXT: Record<AvailableFeature, { about: string; /** What members get: "24 members get …". */ gives: string; /** What stays when it is off. */ off: string; page?: { label: string; href: string } }> = {
  journal: {
    about: 'Private cards for the shows a member went to.', gives: 'a Journal in their Profile', off: 'Cards and photos are kept. Members can still download and delete them in Settings, Account.',
    page: { label: 'Limits, storage and deleted photos', href: '/profile/settings/admin/journal' },
  },
  studio: { about: 'Ticket stubs and dream festivals, private to each member.', gives: 'Studio in their Profile', off: 'Stubs and festivals are kept. Members can still download and delete them in Settings, Account.' },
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
export function audienceText({ audience, selected, requirements }: Pick<FeatureAdmin, 'audience' | 'selected' | 'requirements'>): string {
  if (audience === 'everyone') return 'Everyone'
  if (audience === 'selected') return selected.length ? count(selected.length, 'selected member') : 'Selected members, nobody chosen'
  const open = openChecks({ requirements }).length
  return open ? `Off for members, ${count(open, 'check')} open` : 'Off for members'
}

export interface AudienceChange { title: string; text: string; confirm: string }
/** What a change of the audience does, said before it is made. */
export function audienceChange(feature: FeatureAdmin, to: Audience, members: number): AudienceChange {
  const { label, selected, audience } = feature, text = FEATURE_TEXT[feature.feature]
  const active = selected.filter((member) => member.active)
  if (to === 'everyone') return { title: `Turn on ${label} for everyone?`, text: `${doing(members, 'gets', 'get')} ${text.gives} with their next page. ${feature.feature === 'venue_guides' || feature.feature === 'explore' ? '' : 'Each can hide it.'}`.trim(), confirm: `Turn on for ${membersCount(members)}` }
  if (to === 'selected') {
    const lose = audience === 'everyone' ? members - active.length : 0
    return {
      title: `Turn on ${label} for selected members?`,
      text: `${names(selected.map((member) => member.name))} ${selected.length === 1 ? 'gets' : 'get'} ${text.gives}.${lose > 0 ? ` The other ${doing(lose, 'loses', 'lose')} it. Nothing is deleted.` : ''}`,
      confirm: `Turn on for ${membersCount(selected.length)}`,
    }
  }
  return { title: `Turn off ${label}?`, text: `${doing(audience === 'everyone' ? members : active.length, 'loses', 'lose')} it with their next page. ${text.off}`, confirm: 'Turn off' }
}

/** "Mara, Theo and Ines"; from the sixth on a number. */
export function names(list: readonly string[]): string {
  if (list.length <= 1) return list[0] ?? 'Nobody'
  if (list.length > 6) return `${list.slice(0, 5).join(', ')} and ${list.length - 5} more`
  return `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`
}

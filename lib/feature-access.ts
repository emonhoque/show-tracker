// V2.3.6 (FT-0407, DEC-1019, DEC-1079, DEC-1080): the features a full administrator makes available, each a real switch and not only a matter of what is shown.
// Client-safe. The database decides (private.feature_open, public.my_features); a member's own choice to hide a feature is another matter (lib/features.ts).

/** Features that members have had all along: for everyone until an administrator turns one off. */
export const EVERYDAY_FEATURES = [
  'spending', 'merch', 'goals', 'bucket_list', 'top_picks', 'help_me_choose', 'set_of_the_night', 'recap', 'passport', 'badges', 'profile_card',
  'concert_day', 'festival_mode', 'weather', 'calendar_feed',
] as const
export const AVAILABLE_FEATURES = ['studio', 'journal', 'ticket_stubs', 'dream_festivals', 'venue_guides', 'corrections', 'explore', ...EVERYDAY_FEATURES] as const
export type AvailableFeature = (typeof AVAILABLE_FEATURES)[number]
export const AUDIENCES = ['nobody', 'selected', 'everyone'] as const
export type Audience = (typeof AUDIENCES)[number]
/** on: the member has it. preview: a full administrator who asked for it, on all their devices. */
export type FeatureState = 'on' | 'preview' | 'off'
export type FeatureStates = Readonly<Record<AvailableFeature, FeatureState>>

/** What Studio is made of, each with its own audience. The database gives nobody a part who does not have what it belongs to. */
export const STUDIO_PARTS = ['journal', 'ticket_stubs', 'dream_festivals'] as const satisfies readonly AvailableFeature[]
export type StudioPart = (typeof STUDIO_PARTS)[number]

const statesOf = (state: (feature: AvailableFeature) => FeatureState) => Object.fromEntries(AVAILABLE_FEATURES.map((feature) => [feature, state(feature)])) as unknown as FeatureStates
export const ALL_OFF: FeatureStates = statesOf(() => 'off')
/**
 * What a page shows when nobody could say what is on: what members always had stays, so that a moment without an answer takes nothing away, and what is
 * given out one by one does not appear by accident. Only for the frame, Home, the Concert Day tab and a member's page, where the database answers for what
 * is somebody else's; no request of a feature, no copy for offline and no picture is made on this (lib/feature-gate.server.ts).
 */
export const UNKNOWN_STATES: FeatureStates = statesOf((feature) => (EVERYDAY_FEATURES as readonly string[]).includes(feature) ? 'on' : 'off')

/** The answer of public.my_features, or null when it is none. A feature it does not name is off. */
export function featureStatesOf(value: unknown): FeatureStates | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const states = statesOf((feature) => {
    const state = (value as Record<string, unknown>)[feature]
    return state === 'on' || state === 'preview' ? state : 'off'
  })
  // A Studio with nothing in it is no page.
  return STUDIO_PARTS.every((part) => states[part] === 'off') ? { ...states, studio: 'off' } : states
}

/** What a request for a feature that is off is answered, and what its page says. */
export const FEATURE_OFF = 'This is turned off at the moment.'
/** What this member does not have, for the pages (components/features/FeatureVisibility.tsx). */
export const turnedOff = (states: FeatureStates): AvailableFeature[] => AVAILABLE_FEATURES.filter((feature) => states[feature] === 'off')

export interface AvailableToRow { audience: Audience; selected: number }
/** Who has a feature, in words, never by colour alone. */
export const audienceWords = ({ audience, selected }: AvailableToRow, partOf: string | null = null): string => audience === 'everyone' ? (partOf ? `Everyone with ${partOf}` : 'Everyone')
  : audience === 'nobody' ? 'Off' : selected ? `${selected.toLocaleString('en-US')} selected member${selected === 1 ? '' : 's'}` : 'Selected members, nobody chosen'

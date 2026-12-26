/*
 * The optional features a member may hide (FT-0384), in one list. Every page, menu, notification setting and Settings asks here and
 * nowhere else, so a later feature (the Journal, say) joins with one entry and may start hidden.
 *
 * Hiding is display only. It deletes nothing, stops nothing that counts (goals go on) and decides no access: the server answers a
 * member's own requests for a hidden feature as before, and `lib/features.ts` is never part of an authorization check. The database
 * keeps only explicit choices (member_preferences.feature_visibility, MIG-120); a feature without one has its starting state.
 */

export const FEATURES = [
  { id: 'spending', label: 'Spending', about: 'What each show cost you, with totals and averages.', startsVisible: true },
  { id: 'merch', label: 'Merch', about: 'What you bought, by artist.', startsVisible: true },
  { id: 'goals', label: 'Goals', about: 'Targets you set, like 25 shows this year.', startsVisible: true },
  { id: 'bucket_list', label: 'Bucket list', about: 'Artists you still want to see, with alerts when they are added to a show.', startsVisible: true, notifications: 'bucket_list' },
] as const satisfies ReadonlyArray<{ id: string; label: string; about: string; startsVisible: boolean; /** Its category in Notifications. */ notifications?: string }>

export type FeatureId = (typeof FEATURES)[number]['id']
/** The member's own explicit choices: shown (true) or hidden (false). */
export type FeatureChoices = Partial<Record<FeatureId, boolean>>

export const FEATURE_IDS = FEATURES.map(({ id }) => id) as [FeatureId, ...FeatureId[]]

/** The stored value as choices. What this version does not know, or cannot read, is left out and so has its starting state. */
export function featureChoices(stored: unknown): FeatureChoices {
  if (!stored || typeof stored !== 'object') return {}
  return Object.fromEntries(FEATURE_IDS.flatMap((id) => {
    const choice = (stored as Record<string, unknown>)[id]
    return typeof choice === 'boolean' ? [[id, choice]] : []
  }))
}

export function featureVisible(choices: FeatureChoices, id: FeatureId): boolean {
  return choices[id] ?? FEATURES.find((feature) => feature.id === id)!.startsVisible
}

/** The notification categories to offer: a hidden feature's goes with it, and the choice saved for it stays. */
export const shownCategories = <T extends { id: string }>(categories: readonly T[], choices: FeatureChoices): T[] =>
  categories.filter(({ id }) => !FEATURES.some((feature) => 'notifications' in feature && feature.notifications === id && !featureVisible(choices, feature.id)))

export const hiddenFeatures = (choices: FeatureChoices) => FEATURES.filter(({ id }) => !featureVisible(choices, id))

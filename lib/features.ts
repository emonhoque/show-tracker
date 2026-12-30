/*
 * The optional features a member may hide (FT-0384), in one list. Every page, menu, notification setting and Settings asks here and
 * nowhere else, so a later feature joins with one entry and may start hidden.
 *
 * Hiding is display only. It deletes nothing, stops nothing that counts (goals go on) and decides no access: the server answers a
 * member's own requests for a hidden feature as before, and `lib/features.ts` is never part of an authorization check. The database
 * keeps only explicit choices (member_preferences.feature_visibility, MIG-120); a feature without one has its starting state.
 */

import type { AvailableFeature } from '@/lib/feature-access'

export const FEATURES = [
  { id: 'spending', label: 'Spending', about: 'What each show cost you, with totals and averages.', startsVisible: true },
  { id: 'merch', label: 'Merch', about: 'What you bought, by artist.', startsVisible: true },
  { id: 'goals', label: 'Goals', about: 'Targets you set, like 25 shows this year.', startsVisible: true },
  { id: 'bucket_list', label: 'Bucket list', about: 'Artists you still want to see, with alerts when they are added to a show.', startsVisible: true, notifications: 'bucket_list' },
  { id: 'journal', label: 'Journal', about: 'Private cards for the shows you went to, with your photos and words.', startsVisible: true },
  { id: 'studio', label: 'Studio', about: 'Private things you make from your shows, to keep, save or share.', startsVisible: true },
] as const satisfies ReadonlyArray<{ id: string; label: string; about: string; startsVisible: boolean; /** Its category in Notifications. */ notifications?: string }>

export type FeatureId = (typeof FEATURES)[number]['id']
/** The member's own explicit choices: shown (true) or hidden (false). */
export type FeatureChoices = Partial<Record<FeatureId, boolean>>

/**
 * What an administrator has turned off for this member, or never given them (lib/feature-access.ts), is in no list, and every page takes it as hidden, whatever
 * the member once chose. Their choice stays saved and counts again when the feature is back.
 */
export const offeredFeatures = (off: readonly AvailableFeature[]) => FEATURES.filter(({ id }) => !off.includes(id))
export const choicesAsOffered = (choices: FeatureChoices, off: readonly AvailableFeature[]): FeatureChoices =>
  ({ ...choices, ...Object.fromEntries(FEATURES.flatMap(({ id }) => (off.includes(id) ? [[id, false]] : []))) })

/** What a member has in Studio. The Journal beside it is a feature they may hide by itself. */
export interface StudioParts { stubs: boolean; festivals: boolean }
export const NO_PARTS: StudioParts = { stubs: false, festivals: false }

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

/** Notifications of features a member cannot hide, by their category: they are offered while the feature is on. */
const ANNOUNCED: ReadonlyArray<[category: string, feature: AvailableFeature]> = [['achievements', 'badges'], ['festival_schedule', 'festival_mode']]

/** The notification categories to offer: a hidden feature's goes with it, and so does one of a feature that is off. The choice saved for it stays. */
export const shownCategories = <T extends { id: string }>(categories: readonly T[], choices: FeatureChoices, off: readonly AvailableFeature[] = []): T[] =>
  categories.filter(({ id }) => !FEATURES.some((feature) => 'notifications' in feature && feature.notifications === id && !featureVisible(choices, feature.id))
    && !ANNOUNCED.some(([category, feature]) => category === id && off.includes(feature)))

export const hiddenFeatures = (choices: FeatureChoices, features: ReturnType<typeof offeredFeatures>) => features.filter(({ id }) => !featureVisible(choices, id))

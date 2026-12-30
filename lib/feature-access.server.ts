import 'server-only'
import { cookies } from 'next/headers'
import type { SupabaseClient } from '@supabase/supabase-js'
import { AVAILABLE_FEATURES, featureStatesOf, UNKNOWN_STATES, type AvailableFeature, type FeatureState, type FeatureStates } from '@/lib/feature-access'

/**
 * "Preview for me", kept by this browser; the oldest ones keep the names they had. It gives nobody anything: the database shows a preview to full
 * administrators only. Explore has none.
 */
const EARLIER: Partial<Record<AvailableFeature, string>> = { studio: 'st-studio-preview', journal: 'st-journal-preview', ticket_stubs: 'st-stubs-preview', dream_festivals: 'st-festivals-preview', venue_guides: 'st-guide-preview' }
export type PreviewFeature = Exclude<AvailableFeature, 'explore'>
export const PREVIEW_FEATURES = AVAILABLE_FEATURES.filter((feature): feature is PreviewFeature => feature !== 'explore')
export const previewCookie = (feature: PreviewFeature) => EARLIER[feature] ?? `st-preview-${feature}`

export async function wantedPreviews(): Promise<PreviewFeature[]> {
  // Outside a request (a test, a script) there is no browser that could have asked.
  try {
    const store = await cookies()
    return PREVIEW_FEATURES.filter((feature) => store.get(previewCookie(feature))?.value === '1')
  } catch { return [] }
}

async function ask(db: SupabaseClient): Promise<FeatureStates | null> {
  try {
    const { data, error } = await db.rpc('my_features', { p_previews: await wantedPreviews() })
    if (!error) return featureStatesOf(data)
    console.error('The features could not be read:', error.code ?? 'unknown')
  } catch { console.error('The features could not be read') }
  return null
}

/** One question for each session client, which belongs to one request or one page: everything in it shares the answer. */
const asked = new WeakMap<SupabaseClient, Promise<FeatureStates | null>>()
function statesOnce(db: SupabaseClient): Promise<FeatureStates | null> {
  const known = asked.get(db)
  if (known) return known
  const reading = ask(db)
  asked.set(db, reading)
  return reading
}

/** What the caller is shown of every feature, in one question on their own session (public.my_features). */
export const readMyFeatures = async (db: SupabaseClient): Promise<FeatureStates> => (await statesOnce(db)) ?? UNKNOWN_STATES
/** The same for one feature, for whatever must not run on a guess: null when it could not be asked. */
export const featureStateFor = async (db: SupabaseClient, feature: AvailableFeature): Promise<FeatureState | null> => (await statesOnce(db))?.[feature] ?? null

/**
 * Whether new badges are looked for on behalf of this member: paused while badges are off for them. Nothing is lost: evaluation always reads the whole
 * history, so the first one after that awards what was earned meanwhile, once, and announces it together. When nobody could say, it goes on, because an
 * award is the same now or later. What an administrator corrects or withdraws is not paused, and neither is an award already made.
 */
export const badgesAreLookedFor = async (db: SupabaseClient): Promise<boolean> => (await featureStateFor(db, 'badges')) !== 'off'

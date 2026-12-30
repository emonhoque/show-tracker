import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { featureStatesOf, UNKNOWN_STATES, type AvailableFeature, type FeatureState, type FeatureStates } from '@/lib/feature-access'

async function ask(db: SupabaseClient): Promise<FeatureStates | null> {
  try {
    const { data, error } = await db.rpc('my_features')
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
/** The same, or null when it could not be asked. */
export const askMyFeatures = statesOnce
/** The same for one feature, for whatever must not run on a guess: null when it could not be asked. */
export const featureStateFor = async (db: SupabaseClient, feature: AvailableFeature): Promise<FeatureState | null> => (await statesOnce(db))?.[feature] ?? null

/** Whether the member has it, for a part of an answer that belongs to several features: left out when it is off, and when nobody could say. */
export const hasFeature = async (db: SupabaseClient, feature: AvailableFeature): Promise<boolean> => ['on', 'preview'].includes((await featureStateFor(db, feature)) ?? 'off')

/**
 * Whether new badges are looked for on behalf of this member: paused while badges are off for them. Nothing is lost: evaluation always reads the whole
 * history, so the first one after that awards what was earned meanwhile, once, and announces it together. When nobody could say, it goes on, because an
 * award is the same now or later. What an administrator corrects or withdraws is not paused, and neither is an award already made.
 */
export const badgesAreLookedFor = async (db: SupabaseClient): Promise<boolean> => (await featureStateFor(db, 'badges')) !== 'off'

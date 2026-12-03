import { createBrowserClient } from '@supabase/ssr'
import { getSupabasePublicEnv } from './env'

/** Browser Supabase client (publishable key; RLS applies). */
export function createSupabaseBrowserClient() {
  const { url, publishableKey } = getSupabasePublicEnv()
  return createBrowserClient(url, publishableKey)
}

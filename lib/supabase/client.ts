import { createBrowserClient } from '@supabase/ssr'
import { getSupabasePublicEnv } from './env'

/** Browser Supabase client (anon/publishable key; RLS applies). */
export function createSupabaseBrowserClient() {
  const { url, anonKey } = getSupabasePublicEnv()
  return createBrowserClient(url, anonKey)
}

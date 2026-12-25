import 'server-only'
import { cache } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { claimedMember } from '@/lib/supabase/server'

/**
 * The member whose session this request carries, by the signed token the proxy has just refreshed and checked, for what the application
 * shell reads through that member's own row-level security. Checked once per render: everything that asks shares the answer.
 */
export const signedInMember = cache((): Promise<{ supabase: SupabaseClient; userId: string } | null> => claimedMember())

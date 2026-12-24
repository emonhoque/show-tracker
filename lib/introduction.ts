import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * The one-time welcome introduction (MAINT-16, DEC-277, DEC-278). Offered once per account, permanently: the claim in
 * `public.claim_introduction()` (MIG-044) consumes it the moment it is first presented, and nothing can clear it.
 *
 * - `pending`: the account has never been offered it (no preference row, or no claim recorded).
 * - `consumed`: it has been claimed, here or on any other device or browser.
 * - `unknown`: the status could not be read (including before MIG-044 is applied). Treated as "show nothing".
 */
export type IntroductionStatus = 'pending' | 'consumed' | 'unknown'

/**
 * Accounts that claim the welcome from this moment on are offered Getting started on Home (FT-0380); an account that claimed it before
 * finished onboarding under an earlier version and is never onboarded again. Set to the day V2.2 is released.
 */
export const GETTING_STARTED_SINCE = '2026-12-24T00:00:00Z'

export const isNewMember = (claimedAt: string | null | undefined) => Boolean(claimedAt) && Date.parse(claimedAt!) >= Date.parse(GETTING_STARTED_SINCE)

/** What the claim route answers (`POST /api/profile/introduction`). */
export type IntroductionClaim = 'claimed' | 'consumed' | 'not-ready'

/** Reads the signed-in member's own status (RLS: own row only). Never throws. */
export async function readIntroductionStatus(supabase: SupabaseClient, userId: string): Promise<IntroductionStatus> {
  try {
    const { data, error } = await supabase
      .from('member_preferences')
      .select('introduction_claimed_at')
      .eq('user_id', userId)
      .maybeSingle()
    if (error) return 'unknown'
    return data?.introduction_claimed_at ? 'consumed' : 'pending'
  } catch {
    return 'unknown'
  }
}

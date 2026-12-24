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
 * Whether this account chose its look in required setup, as earlier releases asked (`appearance_step` in the user
 * metadata). Setup no longer asks (DEC-827), so new accounts are asked in the introduction. It only decides which
 * screens are offered, never access.
 */
export const hasChosenAppearance = (metadata: Record<string, unknown> | null | undefined): boolean =>
  metadata?.appearance_step === true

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

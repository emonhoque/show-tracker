import type { IntroductionClaim } from '@/lib/introduction'

/**
 * The browser side of the one-time introduction (MAINT-16, DEC-278). Module state, so it outlives React remounts,
 * Strict Mode's double effects and the application shell switching between onboarding and application pages: one
 * claim request per page lifetime, shared by every caller.
 *
 * - `claimed`: this session won the claim and may present the introduction.
 * - `consumed`: already claimed elsewhere (another tab, device or an earlier visit). Nothing to show.
 * - `not-ready`: onboarding is unfinished; nothing was written and a later call may try again.
 * - `failed`: network error, timeout, 401 or 503. Nothing is shown and nothing is retried in this page lifetime; the
 *   next full page load reads the status again (if the claim did commit, it is consumed: never twice beats once).
 */
export type ClaimOutcome = IntroductionClaim | 'failed'
export type Claim = { outcome: ClaimOutcome; /** Start with the appearance step. Only ever true when claimed. */ chooseAppearance: boolean }

export const CLAIM_TIMEOUT_MS = 8000

let attempt: Promise<Claim> | null = null
let finished = false

const answered = (outcome: ClaimOutcome, chooseAppearance = false): Claim => ({ outcome, chooseAppearance })

async function requestClaim(timeoutMs: number): Promise<Claim> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch('/api/profile/introduction', { method: 'POST', cache: 'no-store', signal: controller.signal })
    if (!res.ok) return answered('failed')
    const body = await res.json().catch(() => null) as { status?: unknown; chooseAppearance?: unknown } | null
    if (body?.status === 'claimed') return answered('claimed', body.chooseAppearance === true)
    return answered(body?.status === 'consumed' || body?.status === 'not-ready' ? body.status : 'failed')
  } catch {
    return answered('failed')
  } finally {
    clearTimeout(timer)
  }
}

/** Claims the introduction once per page lifetime; concurrent and later callers share the same answer. */
export function claimIntroduction(timeoutMs = CLAIM_TIMEOUT_MS): Promise<Claim> {
  if (attempt) return attempt
  const current = requestClaim(timeoutMs)
  attempt = current
  // Only an unfinished onboarding may be asked again (after the next route change).
  void current.then(({ outcome }) => { if (outcome === 'not-ready' && attempt === current) attempt = null })
  return current
}

/** The introduction was shown and closed in this page lifetime: no remount presents it again. */
export function finishIntroduction() {
  finished = true
}

export function isIntroductionFinished() {
  return finished
}

/** Tests only: forget the page-lifetime state. */
export function resetIntroductionClientForTests() {
  attempt = null
  finished = false
}

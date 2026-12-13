import 'server-only'

// Email settings for the application's own messages (B-122, DEC-466 D-5, D-9). Read per request, never cached, never logged.
//
// - RESEND_API_KEY: the environment's existing Resend sending key, shared with Supabase Auth's SMTP (D-5, accepted
//   trade-off: rotating or revoking it affects both). Without it the application sends nothing.
// - Outside the production deployment (VERCEL_ENV !== 'production': Preview and local builds) an email goes only to an
//   address listed in EMAIL_TEST_RECIPIENTS, so testing can never reach a real member (D-5).
// - INVITATION_EMAIL_DAILY_LIMIT: invitation emails per rolling 24 hours, 40 by default, at most 100 (the Resend free
//   daily quota, which Supabase Auth's mail shares).

export const INVITATION_EMAIL_DEFAULT_LIMIT = 40
export const INVITATION_EMAIL_MAX_LIMIT = 100
export const INVITATION_EMAIL_COOLDOWN_SECONDS = 60

export interface EmailSettings {
  production: boolean
  apiKey: string | null
  testRecipients: ReadonlySet<string>
  dailyLimit: number
  /** The production deployment's own origin, from Vercel; null elsewhere. */
  productionOrigin: string | null
}

type Env = Record<string, string | undefined>

export function readEmailSettings(env: Env = process.env): EmailSettings {
  const production = env.VERCEL_ENV === 'production'
  const apiKey = env.RESEND_API_KEY?.trim() || null
  const testRecipients = new Set(production ? [] : (env.EMAIL_TEST_RECIPIENTS ?? '')
    .split(',').map((value) => value.trim().toLowerCase()).filter((value) => /^[^\s@]+@[^\s@]+$/.test(value)))
  const raw = env.INVITATION_EMAIL_DAILY_LIMIT?.trim()
  const parsed = raw && /^\d{1,3}$/.test(raw) ? Number(raw) : NaN
  const dailyLimit = Number.isInteger(parsed) && parsed <= INVITATION_EMAIL_MAX_LIMIT ? parsed : INVITATION_EMAIL_DEFAULT_LIMIT
  const host = env.VERCEL_PROJECT_PRODUCTION_URL?.trim().toLowerCase()
  const productionOrigin = production && host && /^[a-z0-9.-]+\.[a-z]{2,}$/.test(host) ? `https://${host}` : null
  return { production, apiKey, testRecipients, dailyLimit, productionOrigin }
}

/** Why this environment will not email this address, or null when it may. */
export function emailBlockedReason(settings: EmailSettings, email: string): 'not_configured' | 'not_allowed_here' | null {
  if (!settings.apiKey) return 'not_configured'
  if (!settings.production && !settings.testRecipients.has(email.toLowerCase())) return 'not_allowed_here'
  return null
}

/** The origin links in an email point to: the production domain in production, otherwise the deployment that was asked. */
export function emailLinkOrigin(settings: EmailSettings, requestOrigin: string): string {
  return settings.productionOrigin ?? requestOrigin
}

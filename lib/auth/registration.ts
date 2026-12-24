import { z } from 'zod'

export const registrationModeSchema = z.enum(['invite_only', 'open', 'closed'])
export type RegistrationMode = z.infer<typeof registrationModeSchema>

export const registrationModes = {
  invite_only: { label: 'Invite only', description: 'New members need a valid invitation for their email address.' },
  open: { label: 'Open registration', description: 'Anyone with a verified email address can create a member account.' },
  closed: { label: 'Registration closed', description: 'New accounts are blocked, including invited accounts. Existing members can still sign in.' },
} satisfies Record<RegistrationMode, { label: string; description: string }>

export const registrationSettingsSchema = z.object({
  mode: registrationModeSchema,
  revision: z.number().int().nonnegative(),
  updated_at: z.iso.datetime({ offset: true }),
  changed_by_name: z.string().nullable(),
})
export type RegistrationSettings = z.infer<typeof registrationSettingsSchema>

export const oauthProviderSchema = z.enum(['google', 'discord'])
export type OAuthProvider = z.infer<typeof oauthProviderSchema>
export const oauthProviders = { google: 'Google', discord: 'Discord' } as const

/** The token of an invitation link: 32 random bytes in hex. */
export const invitationTokenSchema = z.string().regex(/^[a-f0-9]{64}$/)

export const registrationUnavailable = 'Registration is temporarily unavailable.'
export const registrationClosed = 'Registration is currently closed.'
export const invitationRequired = 'Registration requires a valid invitation.'
export const verifiedEmailRequired = 'Use a Google or Discord account with a verified email address.'

export function oauthFailureNotice(params: URLSearchParams) {
  const error = params.get('error')
  const code = params.get('error_code')
  const description = params.get('error_description')?.toLowerCase() ?? ''

  if (description.includes(invitationRequired.toLowerCase())) return 'invitation_required'
  if (description.includes(registrationUnavailable.toLowerCase())) return 'registration_unavailable'
  if (code === 'signup_disabled' || description.includes(registrationClosed.toLowerCase())) return 'signup_not_allowed'
  if (code === 'email_not_confirmed' || code === 'provider_email_needs_verification' ||
    description.includes('verified email is required') ||
    description.includes('error getting user email from external provider')) return 'oauth_email_required'
  if (error === 'access_denied' || code === 'access_denied' || description.includes('access_denied')) return 'oauth_cancelled'
  return 'auth_callback_failed'
}

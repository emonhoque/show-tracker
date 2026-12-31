import { z } from 'zod'
import { invitationRequired, registrationClosed, registrationModeIds, registrationUnavailable } from '@/lib/auth/registration-words'

export * from '@/lib/auth/registration-words'

export const registrationModeSchema = z.enum(registrationModeIds)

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
  // What Auth says when the database refuses it (MIG-175): the address is known here, but this account at Google or Discord is not connected to it.
  if (description.includes('error creating identity') || description.includes('sign-in method is not confirmed yet')) return 'method_not_connected'
  if (error === 'access_denied' || code === 'access_denied' || description.includes('access_denied')) return 'oauth_cancelled'
  return 'auth_callback_failed'
}

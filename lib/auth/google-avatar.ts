import type { User } from '@supabase/supabase-js'
import { isGooglePhotoUrl } from '@/lib/avatar-url'

/**
 * The Google profile photo offered at onboarding, or null. Only a URL that also satisfies
 * the database avatar CHECK (MIG-017) is returned, so saving it cannot fail the profile
 * update. A Discord (or any other provider) photo is never offered or stored.
 */
export function getGoogleAvatar(user: User): string | null {
  const identity = user.identities?.find((item) => item.provider === 'google')
  const photo = identity?.identity_data?.picture ?? identity?.identity_data?.avatar_url
  return typeof photo === 'string' && isGooglePhotoUrl(photo) ? photo : null
}

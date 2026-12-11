import { trustedBlobHosts } from '@/lib/blob-store'

/**
 * Profile photos may come only from places the application itself writes to or reads
 * from: the trusted Blob store (the app's own re-encoded uploads, exact host) and the
 * Google profile photo hosts offered during onboarding. Any other Blob store is refused:
 * anyone can create one. Members can update their own `avatar_url` directly, so every read
 * that reaches another member goes through this check (L-01).
 *
 * These two patterns mirror the database CHECK `profiles_avatar_url_trusted` (MIG-017)
 * exactly, so a value this module accepts is never one the database refuses. That matters
 * at onboarding, where a refused photo would fail the whole profile update. Keep them
 * identical to the constraint profiles_avatar_url_trusted in supabase/migrations/*_baseline_r1_schema.sql. Discord photos are
 * never copied to a profile.
 */
const MAX_LENGTH = 2048
const blobPhoto = new RegExp(`^https://(?:${trustedBlobHosts().map((host) => host.replaceAll('.', '\\.')).join('|')})/\\S*$`, 'i')
const googlePhoto = /^https:\/\/lh[1-6]\.googleusercontent\.com\/\S*$/i

// The scheme is checked case-sensitively (the patterns above ignore case for the host):
// the database rollback constraint is the case-sensitive '^https://' of MIG-007.
function hasHttpsScheme(value: string): boolean {
  return value.startsWith('https://')
}

export function isGooglePhotoUrl(value: string | null | undefined): boolean {
  return Boolean(value) && value!.length <= MAX_LENGTH && hasHttpsScheme(value!) && googlePhoto.test(value!)
}

export function isTrustedAvatarUrl(value: string | null | undefined): boolean {
  if (!value || value.length > MAX_LENGTH || !hasHttpsScheme(value)) return false
  return blobPhoto.test(value) || googlePhoto.test(value)
}

export function trustedAvatarUrl(value: string | null | undefined): string | null {
  return value && isTrustedAvatarUrl(value) ? value : null
}

// Supabase environment configuration for V2 (modern API keys only).
// Missing or malformed values fail loudly: there is no fallback to legacy
// keys or to any other project.
//
// This module is safe to import from client code: it only reads NEXT_PUBLIC_*
// values. The secret key getter lives in project-guard.ts (server only).

/** `sb_publishable_…`: opaque, not a JWT. Safe to expose to browsers. */
export const PUBLISHABLE_KEY_PATTERN = /^sb_publishable_[A-Za-z0-9_-]{16,}$/

/** `sb_secret_…`: opaque, not a JWT. Server only. */
export const SECRET_KEY_PATTERN = /^sb_secret_[A-Za-z0-9_-]{16,}$/

export function getSupabasePublicEnv(): { url: string; publishableKey: string } {
  // Referenced literally so Next.js can inline them in client bundles.
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  if (!url) throw new Error('Missing NEXT_PUBLIC_SUPABASE_URL (V2 Supabase project URL)')
  if (!publishableKey) {
    throw new Error('Missing NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY (V2 publishable key, sb_publishable_…)')
  }
  if (!PUBLISHABLE_KEY_PATTERN.test(publishableKey)) {
    throw new Error('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY must be a modern publishable key (sb_publishable_…)')
  }
  return { url, publishableKey }
}

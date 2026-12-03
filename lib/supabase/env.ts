// Supabase environment configuration for V2.
// Missing values fail loudly: there is no fallback to any other project.

export function getSupabasePublicEnv(): { url: string; anonKey: string } {
  // Referenced literally so Next.js can inline them in client bundles.
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  // Publishable key (sb_publishable_...) preferred; legacy anon JWT accepted.
  // Both are the same V2 public key role; neither falls back to another project.
  const anonKey =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url) throw new Error('Missing NEXT_PUBLIC_SUPABASE_URL (V2 Supabase project URL)')
  if (!anonKey) {
    throw new Error('Missing NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY (V2 Supabase publishable key)')
  }
  return { url, anonKey }
}

export function getSupabaseServiceEnv(): { url: string; serviceRoleKey: string } {
  const url = process.env.SUPABASE_URL
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url) throw new Error('Missing SUPABASE_URL (V2 Supabase project URL)')
  if (!serviceRoleKey) throw new Error('Missing SUPABASE_SERVICE_ROLE_KEY (V2 service role key)')

  // Guard against mixing projects: server and browser clients must target
  // the same Supabase project.
  const publicUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  if (publicUrl && normalize(publicUrl) !== normalize(url)) {
    throw new Error('SUPABASE_URL and NEXT_PUBLIC_SUPABASE_URL point to different projects')
  }
  return { url, serviceRoleKey }
}

function normalize(url: string): string {
  return url.trim().replace(/\/+$/, '').toLowerCase()
}

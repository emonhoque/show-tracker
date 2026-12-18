/*
 * Which database an offline copy belongs to (FT-0275). The browser keeps storage per site, so production, a Preview, local
 * development and the public demo never share a copy; this label is a second, independent check, so that a copy written
 * against one database is never shown by a build that talks to another (for example after a local configuration change).
 * A short fingerprint of the public project address, the same on the server and in the browser; it is not a secret and
 * carries nothing a visitor cannot already read in the page.
 */
export function offlineEnvironment(url: string | undefined = process.env.NEXT_PUBLIC_SUPABASE_URL): string {
  const text = (url ?? 'unset').trim().replace(/\/+$/, '').toLowerCase()
  // FNV-1a, 32 bits: a stable label, not a security measure.
  let hash = 0x811c9dc5
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return `db-${hash.toString(16).padStart(8, '0')}`
}

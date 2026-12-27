// How two names are compared (MAINT-17, shared since V2.2.5 by the importers and the directory files). A name is never proof of identity: the same
// or a similar one is only offered. Pure and client-safe.
import { normalizedArtistName } from '@/lib/artist-attendance'
import { looseKey } from '@/lib/loose-key'
import { suggestRegion } from '@/lib/venue-region'

/** The exact key: the same rule as private.artist_name_key (NFC, whitespace collapsed and trimmed, ASCII case folded). */
export const nameKey = (value: string | null | undefined) => normalizedArtistName(value ?? '')

/**
 * Whether two city texts mean the same city: "Boston" and "Boston, MA" do. Two texts that both name a state, and different ones, do not.
 */
export function sameCity(a: string | null | undefined, b: string | null | undefined): boolean {
  const [x, y] = [a, b].map((text) => {
    const [, name, state] = /^(.*?)(?:,\s*|\s+)([A-Z]{2})\.?$/.exec((text ?? '').trim()) ?? []
    return state && suggestRegion(text!) ? { name: nameKey(name), state } : { name: nameKey(text), state: '' }
  })
  return x.name === y.name && (!x.state || !y.state || x.state === y.state)
}

function editDistance(a: string, b: string, cap: number): number {
  if (Math.abs(a.length - b.length) > cap) return cap + 1
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const current = [i]
    let best = i
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      best = Math.min(best, current[j])
    }
    if (best > cap) return cap + 1
    previous = current
  }
  return previous[b.length]
}

/** Similar names: equal loosely, one containing the other (4+ characters), or at most two edits apart (6+ characters). */
export function similarNames(a: string, b: string): boolean {
  const x = looseKey(a)
  const y = looseKey(b)
  if (!x || !y) return false
  if (x === y) return true
  if (Math.min(x.length, y.length) >= 4 && (x.includes(y) || y.includes(x))) return true
  return Math.min(x.length, y.length) >= 6 && editDistance(x, y, 2) <= 2
}

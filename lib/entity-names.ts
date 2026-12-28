// How two names are compared (MAINT-17, shared since V2.2.5 by the importers and the directory files). A name is never proof of identity: the same
// or a similar one is only offered. Pure and client-safe.
import { normalizedArtistName } from '@/lib/artist-attendance'
import { looseKey } from '@/lib/loose-key'
import { CA_PROVINCE_CODES, US_STATE_CODES, normalizeRegion, textRegionOf } from '@/lib/place-identity'

/** The exact key: the same rule as private.artist_name_key (NFC, whitespace collapsed and trimmed, ASCII case folded). */
export const nameKey = (value: string | null | undefined) => normalizedArtistName(value ?? '')

/** A city text without the state or province at its end, and that state: "Boston, MA", "Boston MA", and after a comma also its name, "Las Vegas, Nevada". */
function townOf(text: string): { name: string; state: string } {
  const coded = textRegionOf(text)
  if (coded) return { name: nameKey(coded.base), state: coded.region }
  const [, base, tail] = /^(.*\S)\s*,\s*([^,]+)$/.exec(text.trim()) ?? []
  const [us, ca] = tail ? [normalizeRegion(tail, 'US'), normalizeRegion(tail, 'CA')] : []
  const state = us && US_STATE_CODES.includes(us) ? us : ca && CA_PROVINCE_CODES.includes(ca) ? ca : ''
  return state ? { name: nameKey(base), state } : { name: nameKey(text), state: '' }
}

/**
 * Whether two city texts mean the same city: "Boston" and "Boston, MA" do. Two texts that both name a state, and different ones, do not.
 */
export function sameCity(a: string | null | undefined, b: string | null | undefined): boolean {
  const [x, y] = [a, b].map((text) => townOf(text ?? ''))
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

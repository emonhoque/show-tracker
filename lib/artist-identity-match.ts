// WP-02 (B-91, G-50): the one rule for "this new Spotify artist may be the same act as an existing artist that has no
// Spotify profile". Pure and client-safe. The server decides with it (lib/artist-identity-guard.ts); no screen matches
// names on its own. It replaces the importer-grade `similarNames` for the guard and the hint; `similarNames` stays only in
// the show-import review, where a person sees every candidate.
//
//   T1 "same name"   equal after the strict key. Blocks a member until they choose.
//   T2 "close name"  within one edit after the strict key, both at least 8 characters, neither containing the other.
//                    Informational only: never blocks.
//
// Not a candidate: an identity that already has a Spotify id (Spotify distinguishes them), a name contained in another
// ("Chozen" inside "The Chosen"), a one-character difference between short names ("Chozen" and "Cho$en").

export type IdentityTier = 'same_name' | 'close_name'

/** What the guard needs to know about an existing artist without a Spotify profile. */
export interface IdentityCandidateSource {
  id: string
  artist_name: string
  disambiguation: string | null
  slug?: string | null
}

export interface IdentityCandidate extends IdentityCandidateSource {
  tier: IdentityTier
  /** Shows this identity is billed on, each once. Filled by the server; part of what the person is shown. */
  lineup_count: number
}

/** How many shows an artist's line-up entries are for: two sets at one show are one show, as search and the artist page count. */
export const showsBilledOn = (entries: readonly { show_id: string }[]): number => new Set(entries.map((entry) => entry.show_id)).size

/**
 * The strict key: Unicode NFKC, case-folded, accents folded, `&` read as "and", a leading "the " ignored, punctuation
 * and symbols removed, whitespace collapsed. An empty key (a name made only of symbols) falls back to the collapsed,
 * case-folded string so two such names compare exactly instead of all matching each other.
 */
export function identityKey(value: string | null | undefined): string {
  const raw = (value ?? '').normalize('NFKC').toLowerCase()
  const folded = raw.normalize('NFD').replace(/\p{M}/gu, '').replace(/&/g, ' and ')
  const words = folded.replace(/[^\p{L}\p{N}\s]+/gu, '').replace(/\s+/g, ' ').trim().replace(/^the /, '')
  return words || raw.replace(/\s+/g, ' ').trim()
}

/** True when the two strings are at most one insertion, deletion or substitution apart. */
function withinOneEdit(a: string, b: string): boolean {
  if (a === b) return true
  if (Math.abs(a.length - b.length) > 1) return false
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a]
  let i = 0
  while (i < shorter.length && shorter[i] === longer[i]) i++
  if (shorter.length === longer.length) return shorter.slice(i + 1) === longer.slice(i + 1)
  return shorter.slice(i) === longer.slice(i + 1)
}

/** The tier of one existing name against an incoming one, or null when it is not a candidate. */
export function identityTier(existingName: string, incomingName: string): IdentityTier | null {
  const x = identityKey(existingName)
  const y = identityKey(incomingName)
  if (!x || !y) return null
  if (x === y) return 'same_name'
  if (x.length >= 8 && y.length >= 8 && !x.includes(y) && !y.includes(x) && withinOneEdit(x, y)) return 'close_name'
  return null
}

/**
 * Candidates among `existing` (identities WITHOUT a Spotify id: the caller reads only those) for an incoming name.
 * Same-name candidates first; order is otherwise the order given. `lineup_count` is left at 0 for the server to fill.
 */
export function classifyCandidates(existing: readonly IdentityCandidateSource[], incomingName: string): IdentityCandidate[] {
  const found: IdentityCandidate[] = []
  for (const artist of existing) {
    const tier = identityTier(artist.artist_name, incomingName)
    if (tier) found.push({ ...artist, tier, lineup_count: 0 })
  }
  return [...found.filter((c) => c.tier === 'same_name'), ...found.filter((c) => c.tier === 'close_name')]
}

export const blockingCandidates = (candidates: readonly IdentityCandidate[]) => candidates.filter((c) => c.tier === 'same_name')

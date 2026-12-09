// MAINT-20 (20D): conservative matching of Show Tracker artists to Apple Music search results. Pure and client-safe.
// A name that matches exactly is a reason to suggest, never proof: a strong suggestion is only ever preselected for the
// administrator to review, and nothing here persists anything. Apple supplies no artwork or popularity, so the only signals
// are the name, the primary genre and the profile link, which the administrator can open.
import type { AppleMusicCandidate } from '@/lib/apple-music'

export type MatchKind = 'strong' | 'multiple' | 'none'

export interface MatchResult {
  kind: MatchKind
  /** The candidates worth showing: exact name matches first, then close names. Empty for "none". */
  candidates: AppleMusicCandidate[]
  /** The identifier preselected for review (a strong suggestion only); never set for "multiple" or "none". */
  preselected: string | null
  /** Why the suggestion is not strong, or what to check, in one sentence. */
  note: string | null
}

/** Letters and digits only, case and accents folded, "&" as "and". */
export function matchKey(name: string): string {
  return name.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ')
}
const withoutThe = (key: string) => key.replace(/^the /, '')
const sameName = (a: string, b: string) => {
  const x = matchKey(a)
  const y = matchKey(b)
  return x !== '' && (x === y || withoutThe(x) === withoutThe(y))
}

function distance(a: string, b: string): number {
  if (a === b) return 0
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) row.push(Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)))
    previous = row
  }
  return previous[b.length]
}

/** A name that is close but not equal: one contains all words of the other, or they differ by a small spelling error. */
function closeName(a: string, b: string): boolean {
  const x = withoutThe(matchKey(a))
  const y = withoutThe(matchKey(b))
  if (!x || !y || x === y) return false
  const tokensX = x.split(' ')
  const tokensY = y.split(' ')
  const [small, large] = tokensX.length <= tokensY.length ? [tokensX, tokensY] : [tokensY, tokensX]
  if (small.join('').length >= 4 && small.every((token) => large.includes(token))) return true
  const longest = Math.max(x.length, y.length)
  return longest >= 5 && distance(x, y) <= Math.max(1, Math.floor(longest * 0.15))
}

export interface MatchContext {
  /** The artist's own Show Tracker identifier, so a profile it already holds is not treated as another artist's. */
  artistId: string
  /** Another Show Tracker artist shares this name (B-91): a name match proves even less. */
  sameNameElsewhere: boolean
  /** The Show Tracker artist that already holds an Apple Music identifier, or null. */
  holderOf: (appleId: string) => { id: string; artist_name: string } | null
}

export function classifyMatch(artist: { artist_name: string; disambiguation: string | null }, found: readonly AppleMusicCandidate[], context: MatchContext): MatchResult {
  const taken = (candidate: AppleMusicCandidate) => {
    const holder = context.holderOf(candidate.id) ?? candidate.show_tracker
    return holder !== null && holder.id !== context.artistId
  }
  const usable = found.filter((candidate) => !taken(candidate))
  const exact = usable.filter((candidate) => sameName(candidate.name, artist.artist_name))
  const close = usable.filter((candidate) => !exact.includes(candidate) && closeName(candidate.name, artist.artist_name))

  if (exact.length === 0 && close.length === 0) {
    const heldExact = found.find((candidate) => taken(candidate) && sameName(candidate.name, artist.artist_name))
    const holder = heldExact ? (context.holderOf(heldExact.id) ?? heldExact.show_tracker) : null
    return {
      kind: 'none', candidates: [], preselected: null,
      note: holder ? `Apple Music’s “${heldExact!.name}” is already linked to ${holder.artist_name}.` : found.length === 0 ? 'Apple Music returned no artists.' : 'No Apple Music artist has a matching name.',
    }
  }
  if (exact.length === 1 && !context.sameNameElsewhere && !artist.disambiguation) {
    return { kind: 'strong', candidates: [exact[0], ...close].slice(0, 5), preselected: exact[0].id, note: null }
  }
  const candidates = [...exact, ...close].slice(0, 5)
  let note: string
  if (exact.length > 1) note = `${exact.length} Apple Music artists share this name. Open each profile to choose.`
  else if (exact.length === 1 && context.sameNameElsewhere) note = 'Another Show Tracker artist has this name too, so a name match is not enough. Check the profile.'
  else if (exact.length === 1) note = `This artist has the note “${artist.disambiguation}” because several acts share the name. Check the profile.`
  else note = 'No exact name match. These names are close; open the profile to check.'
  return { kind: 'multiple', candidates, preselected: null, note }
}

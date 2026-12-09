// MAINT-21: Apple Music links for Spotify-tracked releases. Pure and client-safe: the stored link rules, the parser for a
// pasted link, the reader for Apple's iTunes Search API answers, and the matching engine that decides whether one Apple
// Music release is reliably the same release as a Show Tracker (Spotify) release. Nothing here fetches anything: a pasted
// link is parsed for its identifier only, and the server verifies that identifier against Apple's fixed lookup endpoint.
//
// Matching in one paragraph (documented in docs/v2/MAINT-21-APPLE-MUSIC-RELEASE-LINKING.md §4): titles are compared after
// removing Apple's " - Single"/" - EP" suffix and featured-artist credits, with case, accents, punctuation and spacing
// ignored; version words (remix, live, acoustic, instrumental, deluxe, remaster, sped up…) must agree, and so must what they name (the remixer,
// the venue, the year): a remix matches the same remix, a live recording the same live recording, never a different one. The artist must be
// the same: the linked Apple Music artist id, or an exactly equal credited name. A single never matches an album. Dates and
// track counts add confidence and only reject when they clearly conflict. The best candidate is stored automatically when it
// scores at least MATCH.threshold and clearly beats any other distinct candidate; otherwise the release stays unmatched.

import { APPLE_MUSIC_ID } from '@/lib/apple-music'
import { storedCredits } from '@/lib/release-catalog'

export type AppleReleaseKind = 'album' | 'song'

const ALBUM_URL = /^https:\/\/music\.apple\.com\/[a-z]{2}\/album\/([A-Za-z0-9%._~-]{1,200}\/)?[0-9]{1,15}$/
const SONG_URL = /^https:\/\/music\.apple\.com\/[a-z]{2}\/album\/([A-Za-z0-9%._~-]{1,200}\/)?[0-9]{1,15}\?i=[0-9]{1,15}$/

/** True when a stored link is a valid Apple Music release link (album, single, EP, or a song inside one). */
export function isAppleMusicReleaseUrl(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 300 && (ALBUM_URL.test(value) || SONG_URL.test(value))
}

/** True when the stored link, kind and identifier agree, exactly as the database requires (MIG-051). */
export function appleReleaseLinkMatches(url: unknown, id: unknown, kind: unknown): boolean {
  if (typeof id !== 'string' || !APPLE_MUSIC_ID.test(id) || typeof url !== 'string' || url.length > 300) return false
  if (kind === 'album') return ALBUM_URL.test(url) && url.endsWith(`/${id}`)
  if (kind === 'song') return SONG_URL.test(url) && url.endsWith(`?i=${id}`)
  return false
}

// ---- A pasted link ----------------------------------------------------------------------------------------------------------

export type ReleaseUrlResult = { ok: true; id: string; kind: AppleReleaseKind; storefront: string } | { ok: false; error: string }

const WRONG_PAGE = 'Paste the link to the album, single or EP. It looks like https://music.apple.com/us/album/release-name/123456789.'
const OTHER_KINDS: Record<string, string> = {
  artist: 'an artist profile', playlist: 'a playlist', 'music-video': 'a music video', station: 'a station',
  curator: 'a curator page', 'apple-curator': 'a curator page', label: 'a record label page', radio: 'a radio page', post: 'a post',
}

/**
 * Reads the storefront, kind and identifier from an Apple Music release link. Accepted: https://music.apple.com/<sf>/album/
 * [<slug>/]<id> (an album, single or EP), the same with ?i=<song> (that song), and /<sf>/song/[<slug>/]<id>. Refused: other
 * hosts and schemes, artist profiles, playlists and other pages, malformed numbers. The link itself is never requested.
 */
export function parseAppleMusicReleaseUrl(input: string): ReleaseUrlResult {
  const text = (input ?? '').trim()
  if (!text) return { ok: false, error: 'Paste an Apple Music link.' }
  if (text.length > 500) return { ok: false, error: 'That link is too long to be an Apple Music link.' }
  let url: URL
  try { url = new URL(text) } catch { return { ok: false, error: 'That is not a web address. ' + WRONG_PAGE } }
  if (url.protocol !== 'https:') return { ok: false, error: 'Only https://music.apple.com links are supported.' }
  if (url.username || url.password || url.port) return { ok: false, error: 'That link is not a plain Apple Music link. ' + WRONG_PAGE }
  if (url.hostname !== 'music.apple.com') return { ok: false, error: 'That is not an Apple Music link. It must start with https://music.apple.com/.' }
  const segments = url.pathname.split('/').filter(Boolean)
  const storefront = (segments[0] ?? '').toLowerCase()
  if (!/^[a-z]{2}$/.test(storefront)) return { ok: false, error: WRONG_PAGE }
  const page = (segments[1] ?? '').toLowerCase()
  if (page !== 'album' && page !== 'song') {
    const what = OTHER_KINDS[page]
    return { ok: false, error: what ? `That is a link to ${what}, not a release. ${WRONG_PAGE}` : WRONG_PAGE }
  }
  const rest = segments.slice(2)
  if (rest.length < 1 || rest.length > 2) return { ok: false, error: WRONG_PAGE }
  const last = rest[rest.length - 1]
  if (!APPLE_MUSIC_ID.test(last)) return { ok: false, error: 'That link does not end with an Apple Music number.' }
  if (page === 'song') return { ok: true, id: last, kind: 'song', storefront }
  const song = url.searchParams.get('i')
  if (song !== null) {
    if (!APPLE_MUSIC_ID.test(song)) return { ok: false, error: 'The song number in that link is not valid.' }
    return { ok: true, id: song, kind: 'song', storefront }
  }
  return { ok: true, id: last, kind: 'album', storefront }
}

/**
 * The stored form of Apple's own link for a release Apple just returned: the album link without its query, or for a song
 * the album link with only ?i=<song>. A slug with unusual characters is dropped (Apple redirects the slug-less link).
 * Null when the link does not belong to the identifier.
 */
export function normalizeAppleReleaseLink(raw: unknown, kind: AppleReleaseKind, id: string): string | null {
  if (typeof raw !== 'string' || raw.length > 600 || !APPLE_MUSIC_ID.test(id)) return null
  let url: URL
  try { url = new URL(raw) } catch { return null }
  if (url.protocol !== 'https:' || url.hostname !== 'music.apple.com' || url.port || url.username) return null
  const segments = url.pathname.split('/').filter(Boolean)
  const storefront = (segments[0] ?? '').toLowerCase()
  if (!/^[a-z]{2}$/.test(storefront) || segments[1] !== 'album' || segments.length < 3 || segments.length > 4) return null
  const albumId = segments[segments.length - 1]
  if (!APPLE_MUSIC_ID.test(albumId)) return null
  const slug = segments.length === 4 && /^[A-Za-z0-9%._~-]{1,200}$/.test(segments[2]) ? `${segments[2]}/` : ''
  const base = `https://music.apple.com/${storefront}/album/${slug}${albumId}`
  if (kind === 'album') return albumId === id && ALBUM_URL.test(base) ? base : null
  const song = url.searchParams.get('i')
  const stored = `${base}?i=${id}`
  return song === id && SONG_URL.test(stored) ? stored : null
}

// ---- Apple's answers ----------------------------------------------------------------------------------------------------------

/** What Apple calls the release, judged from its name (" - Single", " - EP") and collection type. */
export type AppleReleaseType = 'single' | 'ep' | 'album' | 'compilation' | 'song'

/** One Apple Music release (or song) as Apple described it. Only what Apple returned; nothing is invented. */
export interface AppleReleaseCandidate {
  kind: AppleReleaseKind
  id: string
  /** The collection's name for an album; the song's name for a song. */
  name: string
  artistName: string
  artistId: string | null
  /** YYYY-MM-DD from Apple's timestamp, or null when Apple gave none. */
  releaseDate: string | null
  /** Tracks on the collection (for a song: on the collection it belongs to), or null. */
  trackCount: number | null
  explicitness: 'explicit' | 'cleaned' | 'notExplicit' | null
  url: string
  appleType: AppleReleaseType
  /** For a song: the collection it is on. */
  collection: { id: string; name: string } | null
}

const clean = (value: unknown, max: number): string | null => {
  if (typeof value !== 'string') return null
  const text = value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()
  return text && text.length <= max ? text : null
}
const numericId = (value: unknown): string | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && APPLE_MUSIC_ID.test(String(value)) ? String(value) : null
const day = (value: unknown): string | null => {
  if (typeof value !== 'string') return null
  const text = value.slice(0, 10)
  return /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(`${text}T00:00:00Z`)) ? text : null
}
const explicitness = (value: unknown) => (value === 'explicit' || value === 'cleaned' || value === 'notExplicit' ? value : null)
const count = (value: unknown) => (typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 999 ? value : null)

function collectionType(name: string, type: unknown): AppleReleaseType {
  if (/\s-\s*single\s*$/i.test(name)) return 'single'
  if (/\s-\s*ep\s*$/i.test(name)) return 'ep'
  return type === 'Compilation' ? 'compilation' : 'album'
}

/**
 * Reads Apple's JSON (search or lookup; collections and songs) into release candidates. A song result also yields the
 * collection it belongs to, because Apple's song search finds singles far more reliably than its album search. Artist
 * records, videos and malformed items are dropped.
 */
export function parseAppleReleaseResults(body: unknown): AppleReleaseCandidate[] | null {
  const root = body as { results?: unknown } | null
  if (!root || typeof root !== 'object' || !Array.isArray(root.results)) return null
  const found = new Map<string, AppleReleaseCandidate>()
  const add = (candidate: AppleReleaseCandidate) => keepBetter(found, candidate)
  for (const item of root.results as unknown[]) {
    const raw = item as Record<string, unknown> | null
    if (!raw || typeof raw !== 'object') continue
    const collectionId = numericId(raw.collectionId)
    const collectionName = clean(raw.collectionName, 300)
    const collectionArtist = clean(raw.collectionArtistName, 300) ?? clean(raw.artistName, 300)
    const collectionUrl = collectionId ? normalizeAppleReleaseLink(raw.collectionViewUrl, 'album', collectionId) : null
    const isCollection = raw.wrapperType === 'collection' && (raw.collectionType === 'Album' || raw.collectionType === 'Compilation')
    const isSong = raw.wrapperType === 'track' && raw.kind === 'song'
    if (!isCollection && !isSong) continue
    if (collectionId && collectionName && collectionArtist && collectionUrl) {
      // A song's date is the song's own (often an earlier single), so it dates the collection only when the song is all of it.
      const trackCount = count(raw.trackCount)
      add({
        kind: 'album', id: collectionId, name: collectionName, artistName: collectionArtist,
        artistId: isCollection ? numericId(raw.artistId) : numericId(raw.collectionArtistId) ?? numericId(raw.artistId),
        releaseDate: isCollection || trackCount === 1 ? day(raw.releaseDate) : null, trackCount, explicitness: explicitness(raw.collectionExplicitness),
        url: collectionUrl, appleType: collectionType(collectionName, isCollection ? raw.collectionType : null), collection: null,
      })
    }
    if (isSong) {
      const trackId = numericId(raw.trackId)
      const trackName = clean(raw.trackName, 300)
      const artistName = clean(raw.artistName, 300)
      const url = trackId ? normalizeAppleReleaseLink(raw.trackViewUrl, 'song', trackId) : null
      if (trackId && trackName && artistName && url && collectionId && collectionName) {
        add({
          kind: 'song', id: trackId, name: trackName, artistName, artistId: numericId(raw.artistId), releaseDate: day(raw.releaseDate),
          trackCount: count(raw.trackCount), explicitness: explicitness(raw.trackExplicitness), url, appleType: 'song',
          collection: { id: collectionId, name: collectionName },
        })
      }
    }
  }
  return [...found.values()]
}

/** Adds a candidate to a set keyed by kind and id, keeping the first unless the newcomer knows the date and it did not. */
export function keepBetter(found: Map<string, AppleReleaseCandidate>, candidate: AppleReleaseCandidate): void {
  const key = `${candidate.kind}:${candidate.id}`
  const previous = found.get(key)
  if (!previous || (previous.releaseDate === null && candidate.releaseDate !== null)) found.set(key, candidate)
}

// ---- Titles -------------------------------------------------------------------------------------------------------------------

/** Letters and digits only; case, accents, apostrophes and punctuation folded; "&" as "and". */
export function foldText(text: string): string {
  return (text ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[‘’‛'`´]/g, '').replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\s+/g, ' ').trim()
}

const FEATURE = /^(?:feat\.?|ft\.?|featuring|with|prod\.?|produced by)(?:\s|$)/i
/** Words that make a different recording or edition. Any difference in these between two titles rejects the pair. */
const VERSION_TAGS: Array<[RegExp, string]> = [
  [/\b(?:remix|remixes|rmx|mix|bootleg|flip|vip)\b/, 'remix'], [/\blive\b/, 'live'], [/\bacoustic\b/, 'acoustic'],
  [/\binstrumentals?\b/, 'instrumental'], [/\b(?:a cappella|acapella|acappella)\b/, 'acapella'], [/\bdemo\b/, 'demo'],
  [/\b(?:deluxe|expanded|anniversary|collector s|special|complete|super)\b/, 'edition'], [/\bremaster(?:ed)?\b/, 'remaster'],
  [/\bsped up\b|\bspeed up\b|\bnightcore\b/, 'sped'], [/\bslowed\b|\breverb\b/, 'slowed'], [/\bedit\b/, 'edit'],
  [/\bversion\b/, 'version'], [/\bkaraoke\b/, 'karaoke'], [/\breprise\b/, 'reprise'], [/\b(?:orchestral|symphonic|piano)\b/, 'arrangement'],
  [/\bextended\b/, 'extended'], [/\bclean\b/, 'clean'], [/\bunplugged\b/, 'live'], [/\bsessions?\b/, 'session'], [/\bcovers?\b/, 'cover'],
]

/** Words that carry no identity of their own in a qualifier ("Deluxe Edition" is "Deluxe"; "Live at the Hall" is "Live Hall"). */
const QUALIFIER_FILLER = new Set(['edition', 'the', 'a', 'an', 'of', 'and', 'at', 'in', 'on', 'from', 'by'])

/**
 * What a qualifier names beyond its version words: the remixer, the venue, the year ("alpha remix" gives "alpha"). Two titles
 * with the same version word are the same version only when this agrees, so "Alpha Remix" never stands for "Beta Remix",
 * "Live at Red Rocks" for "Live at Wembley", or "Remastered 2011" for "Remastered 2015".
 */
export function qualifierIdentity(qualifiers: string[]): string {
  const words = new Set<string>()
  for (const qualifier of qualifiers) {
    let rest = ` ${qualifier} `
    // The edition words themselves stay: "Deluxe" is not "Super Deluxe" or "Expanded", only "Deluxe Edition".
    for (const [pattern, tag] of VERSION_TAGS) if (tag !== 'edition') rest = rest.replace(new RegExp(pattern.source, 'g'), ' ')
    for (const word of rest.split(' ')) if (word && !QUALIFIER_FILLER.has(word)) words.add(word)
  }
  return [...words].sort().join(' ')
}

export interface ParsedTitle {
  /** The title without suffix, feature credits and bracketed or dashed qualifiers, folded. */
  base: string
  /** The folded qualifiers that remain ("taylor s version", "2011 remaster"), sorted. */
  qualifiers: string[]
  /** Version tags found in the qualifiers. */
  tags: string[]
  /** What Apple's suffix says (" - Single", " - EP"), or null. */
  suffix: 'single' | 'ep' | null
}

export function parseTitle(raw: string): ParsedTitle {
  let text = (raw ?? '').normalize('NFKC').trim()
  let suffix: ParsedTitle['suffix'] = null
  const ending = text.match(/\s+-\s+(single|ep)\s*$/i)
  if (ending) {
    suffix = ending[1].toLowerCase() === 'ep' ? 'ep' : 'single'
    text = text.slice(0, ending.index).trim()
  }
  const qualifiers: string[] = []
  text = text.replace(/[([{]([^)\]}]*)[)\]}]/g, (_whole, inner: string) => {
    if (!FEATURE.test(inner.trim())) qualifiers.push(inner)
    return ' '
  })
  // Trailing " - Qualifier" parts ("Song - Live at X", "Album - 2011 Remaster"); a leading part keeps its own dashes.
  const dash = text.split(/\s+[-–—]\s+/)
  if (dash.length > 1) {
    text = dash[0]
    for (const part of dash.slice(1)) if (!FEATURE.test(part.trim())) qualifiers.push(part)
  }
  text = text.replace(/\s+(?:feat\.?|ft\.?|featuring)\s+.*$/i, '')
  const folded = qualifiers.map(foldText).filter(Boolean).sort()
  const tags = [...new Set(folded.flatMap((q) => VERSION_TAGS.filter(([re]) => re.test(q)).map(([, tag]) => tag)))].sort()
  return { base: foldText(text), qualifiers: folded, tags, suffix }
}

// ---- The release being matched ---------------------------------------------------------------------------------------------

export interface MatchableRelease {
  name: string
  release_type: string | null
  release_date: string
  total_tracks: number | null
  /** The stored Spotify credits (releases.artists). */
  artists: unknown
  /** The recording artist's name, used when the credits are empty. */
  artist_name?: string | null
  /** Apple Music artist ids of Show Tracker artists credited on the release (MAINT-20 links). */
  apple_artists?: readonly string[]
}

export function creditNames(release: Pick<MatchableRelease, 'artists' | 'artist_name'>): string[] {
  const names = storedCredits(release.artists).map((credit) => credit.name)
  return names.length ? names : release.artist_name ? [release.artist_name] : []
}

// ---- Scoring ------------------------------------------------------------------------------------------------------------------

export const MATCH = {
  /** The minimum score for an automatic link. */
  threshold: 70,
  /** The best candidate must beat the next distinct candidate by this much, or the release is ambiguous. */
  margin: 8,
  /** Dates further apart than this reject a candidate (a different release or a reissue). */
  maxDays: 400,
} as const

export interface ScoredCandidate {
  candidate: AppleReleaseCandidate
  score: number
  /** Null when the candidate may be linked automatically if it is the clear best; otherwise why it may not. */
  rejected: string | null
  /** Short, plain notes for the administrator's candidate list. */
  notes: string[]
  days: number | null
}

const DAY = 24 * 60 * 60 * 1000
export function dayDifference(a: string | null, b: string | null): number | null {
  if (!a || !b) return null
  const x = Date.parse(`${a.slice(0, 10)}T00:00:00Z`)
  const y = Date.parse(`${b.slice(0, 10)}T00:00:00Z`)
  return Number.isNaN(x) || Number.isNaN(y) ? null : Math.round(Math.abs(x - y) / DAY)
}

function splitArtists(name: string): string[] {
  return name.split(/\s*(?:,|&|\+|\bx\b|\bfeat\.?|\bft\.?|\bfeaturing\b|\bwith\b|\bvs\.?)\s*/i).map(foldText).filter(Boolean)
}

/** Does Apple's artist credit name this release's artist? The linked Apple artist id, or an exactly equal credited name. */
export function artistVerdict(release: MatchableRelease, candidate: AppleReleaseCandidate): 'id' | 'name' | null {
  if (candidate.artistId && release.apple_artists?.includes(candidate.artistId)) return 'id'
  const names = new Set(creditNames(release).map(foldText).filter(Boolean))
  if (names.size === 0) return null
  const whole = foldText(candidate.artistName)
  if (names.has(whole)) return 'name'
  return splitArtists(candidate.artistName).some((part) => names.has(part)) ? 'name' : null
}

const spotifyType = (release: MatchableRelease): 'single' | 'album' | 'compilation' =>
  release.release_type === 'album' ? 'album' : release.release_type === 'compilation' ? 'compilation' : 'single'

/** How well one Apple candidate fits the release. Pure; never throws. */
export function scoreCandidate(release: MatchableRelease, candidate: AppleReleaseCandidate): ScoredCandidate {
  const notes: string[] = []
  let rejected: string | null = null
  const reject = (why: string) => { if (!rejected) rejected = why }
  let score = 0

  const ours = parseTitle(release.name)
  const theirs = parseTitle(candidate.name)
  const sameQualifiers = ours.qualifiers.join('|') === theirs.qualifiers.join('|')
  const sameTags = ours.tags.join('|') === theirs.tags.join('|')
  if (!ours.base || ours.base !== theirs.base) {
    reject('Different title')
    notes.push('Different title')
  } else if (sameQualifiers) {
    score += 40
    notes.push('Same title')
  } else if (sameTags && qualifierIdentity(ours.qualifiers) === qualifierIdentity(theirs.qualifiers)) {
    score += 32
    notes.push('Same title (worded differently)')
  } else if (sameTags) {
    // The same kind of version, but of something different: a different remixer, venue, year or edition. Never linked automatically.
    reject('Different version (a different remixer, venue, year or edition)')
    notes.push('Different version (a different remixer, venue, year or edition)')
  } else {
    const extra = [...new Set([...ours.tags, ...theirs.tags])].filter((tag) => !(ours.tags.includes(tag) && theirs.tags.includes(tag)))
    reject(`Different version (${extra.join(', ') || 'edition'})`)
    notes.push(`Different version (${extra.join(', ') || 'edition'})`)
  }

  const artist = artistVerdict(release, candidate)
  if (artist === 'id') { score += 30; notes.push('Linked Apple Music artist') }
  else if (artist === 'name') { score += 22; notes.push('Same artist name') }
  else { reject('Different artist'); notes.push('Different artist') }

  const type = spotifyType(release)
  const tracks = release.total_tracks
  if (candidate.kind === 'song') {
    if (type !== 'single' || (tracks !== null && tracks > 1)) reject('A song cannot stand for a multi-track release')
    score -= 4
    notes.push(`Song on “${candidate.collection?.name ?? 'an album'}”`)
  } else if (type === 'single') {
    if (candidate.appleType === 'single' || candidate.appleType === 'ep') score += 5
    else if (tracks !== null && candidate.trackCount !== null && tracks !== candidate.trackCount) reject('An album, not this single')
  } else {
    if (candidate.appleType === 'single') reject('A single, not this album')
    else if (candidate.appleType === 'ep') score -= 3
    else score += 5
  }

  const days = dayDifference(release.release_date, candidate.releaseDate)
  if (days === null) notes.push('No release date from Apple')
  else {
    if (days <= 1) score += 20
    else if (days <= 7) score += 12
    else if (days <= 31) score += 6
    else if (days > MATCH.maxDays) reject('Release dates far apart')
    notes.push(days === 0 ? 'Same release date' : `Release dates ${days} day${days === 1 ? '' : 's'} apart`)
  }

  if (candidate.kind === 'album' && tracks !== null && candidate.trackCount !== null) {
    const diff = Math.abs(tracks - candidate.trackCount)
    const larger = Math.max(tracks, candidate.trackCount)
    if (diff === 0) { score += 10; notes.push(`${tracks} ${tracks === 1 ? 'track' : 'tracks'} on both`) }
    else {
      notes.push(`${candidate.trackCount} tracks on Apple Music, ${tracks} on Spotify`)
      if (diff > Math.max(4, Math.ceil(larger * 0.5))) reject('Track counts conflict')
      else if (!(larger >= 6 && diff <= Math.max(2, Math.ceil(larger * 0.15)))) score -= 15
    }
  }
  if (candidate.explicitness === 'cleaned') { score -= 3; notes.push('Clean version') }
  return { candidate, score, rejected, notes, days }
}

export type MatchDecision =
  | { decision: 'match'; best: ScoredCandidate; candidates: ScoredCandidate[] }
  | { decision: 'ambiguous'; best: null; candidates: ScoredCandidate[] }
  | { decision: 'none'; best: null; candidates: ScoredCandidate[] }

/** Editions that differ only in being explicit or clean (or are duplicate uploads) count as one choice. */
const twinKey = (s: ScoredCandidate) => {
  const title = parseTitle(s.candidate.name)
  return [s.candidate.kind, title.base, title.qualifiers.join('|'), s.candidate.releaseDate, s.candidate.trackCount, foldText(s.candidate.artistName)].join('~')
}

/**
 * The automatic decision over everything gathered for one release. Eligible candidates have no rejection and score at least
 * MATCH.threshold. When any album, single or EP is eligible, songs give way to it. Twins (the explicit and clean editions of
 * one release, or duplicate uploads) count as one choice: the explicit or unflagged edition is kept, as listeners expect.
 * One choice clearly ahead (by MATCH.margin) is a match; two or more close together are ambiguous; none eligible is none.
 * The candidates come back sorted for display, best first.
 */
export function decideMatch(release: MatchableRelease, found: readonly AppleReleaseCandidate[]): MatchDecision {
  const scored = found.map((candidate) => scoreCandidate(release, candidate))
    .sort((a, b) => Number(a.rejected !== null) - Number(b.rejected !== null) || b.score - a.score || a.candidate.id.localeCompare(b.candidate.id))
  let eligible = scored.filter((s) => s.rejected === null && s.score >= MATCH.threshold)
  if (eligible.some((s) => s.candidate.kind === 'album')) eligible = eligible.filter((s) => s.candidate.kind === 'album')
  const choices = new Map<string, ScoredCandidate>()
  for (const s of eligible) {
    const key = twinKey(s)
    const kept = choices.get(key)
    const better = !kept || (kept.candidate.explicitness === 'cleaned' && s.candidate.explicitness !== 'cleaned') || (kept.candidate.explicitness === s.candidate.explicitness && s.score > kept.score)
    if (better) choices.set(key, s)
  }
  const ranked = [...choices.values()].sort((a, b) => b.score - a.score || a.candidate.id.localeCompare(b.candidate.id))
  if (ranked.length === 0) return { decision: 'none', best: null, candidates: scored }
  if (ranked.length > 1 && ranked[0].score - ranked[1].score < MATCH.margin) return { decision: 'ambiguous', best: null, candidates: scored }
  return { decision: 'match', best: ranked[0], candidates: scored }
}

// ---- What to ask Apple ------------------------------------------------------------------------------------------------------

export type AppleReleaseQuery =
  | { type: 'catalog'; artistId: string }
  | { type: 'search'; entity: 'song' | 'album'; term: string }

/**
 * The requests for one release, cheapest and most reliable first; the caller stops as soon as one yields a match. The linked
 * Apple artist's catalog (one lookup serves every release of that artist in a run) comes first. Apple's album search is
 * poor, so a song search follows (it also finds the single or album each song is on); an album search is added for albums.
 */
export function releaseQueries(release: MatchableRelease): AppleReleaseQuery[] {
  const queries: AppleReleaseQuery[] = (release.apple_artists ?? []).filter((id) => APPLE_MUSIC_ID.test(id)).slice(0, 2)
    .map((artistId) => ({ type: 'catalog', artistId }))
  const artist = creditNames(release)[0] ?? ''
  const title = parseTitle(release.name)
  const words = [title.base, ...title.qualifiers].join(' ')
  const term = `${foldText(artist)} ${words}`.replace(/\s+/g, ' ').trim().slice(0, 100)
  if (term) {
    queries.push({ type: 'search', entity: 'song', term })
    if (spotifyType(release) !== 'single') queries.push({ type: 'search', entity: 'album', term })
  }
  return queries
}

/** What the release is on Apple Music, in words, for the candidate list. */
export function appleTypeLabel(candidate: Pick<AppleReleaseCandidate, 'appleType'>): string {
  switch (candidate.appleType) {
    case 'single': return 'Single'
    case 'ep': return 'EP'
    case 'compilation': return 'Compilation'
    case 'song': return 'Song'
    default: return 'Album'
  }
}

import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { parseSpotifyLink, type SpotifyKind } from '@/lib/artist-link-input'
import { artistPath, isSpotifyArtistId, isTrustedArtworkUrl } from '@/lib/entities'
import { MUSIC_CATEGORIES, MUSIC_KIND, musicKey, pickKey, type HallMusic, type HallPicks, type MusicCategory, type MusicPick } from '@/lib/hall-of-fame'
import { storedCredits } from '@/lib/release-catalog'
import { getArtist, getSpotifyItem, isSpotifyConfigured, type SpotifyItem } from '@/lib/spotify'
import { idChunks } from '@/lib/statistics-read'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'

// Favorite artists, songs and albums (FT-0389, FT-0158): what a stored pick names, what a member may search, and what a pasted Spotify link names.
// Reads run on the member's session. A link is only ever parsed for its identifier (lib/artist-link-input.ts), which goes to Spotify's one fixed
// address for that kind; no address a member gave is requested. What the application already has is used as it is. Anything else becomes a music
// reference when it is saved, with what Spotify answered and never with words from the browser. No artist or release is created, tracked or followed.

export const RESULTS = 30
const SPOTIFY_OF = { artists: 'artist', songs: 'track', albums: 'album' } as const satisfies Record<MusicCategory, SpotifyKind>
const CATEGORY_OF = { artist: 'artists', track: 'songs', album: 'albums' } as const satisfies Record<SpotifyKind, MusicCategory>
const A_KIND = { artists: 'an artist', songs: 'a song', albums: 'an album' } as const satisfies Record<MusicCategory, string>

const picture = (value: unknown) => (isTrustedArtworkUrl(value) ? value : null)
const spotifyPage = (kind: SpotifyKind, id: string) => `https://open.spotify.com/${kind}/${id}`
/** `%`, `_` and `\` are literal in a member's search. */
const pattern = (query: string) => `%${query.replace(/[\\%_]/g, (c) => `\\${c}`)}%`

const ARTIST_COLUMNS = 'id, slug, artist_name, spotify_id, image_url'
const RELEASE_COLUMNS = 'id, name, spotify_id, image_url, release_type, total_tracks, release_date, artists, artist:artists(artist_name)'
const REFERENCE_COLUMNS = 'id, kind, spotify_id, name, artists, image_url'
interface ArtistRow { id: string; slug: string | null; artist_name: string; spotify_id: string | null; image_url: string | null }
interface ReleaseRow { id: string; name: string; spotify_id: string; image_url: string | null; release_type: string | null; total_tracks: number | null; release_date: string; artists: unknown; artist: { artist_name: string } | null }
interface ReferenceRow { id: string; kind: SpotifyKind; spotify_id: string; name: string; artists: string | null; image_url: string | null }

/** A single of up to three tracks is chosen as a song; Spotify calls a longer EP a single too, and that is an album here. */
export const isAlbum = (type: string | null | undefined, tracks: number | null | undefined) => type !== 'single' || (tracks ?? 0) > 3

export const ofArtist = (row: ArtistRow): HallMusic => ({
  kind: 'artist', key: musicKey('artist', row.spotify_id ?? row.id), pick: { artist: row.id }, name: row.artist_name, by: null, image: picture(row.image_url), href: artistPath(row),
})
const ofRelease = (row: ReleaseRow): HallMusic => ({
  kind: 'album', key: musicKey('album', row.spotify_id), pick: { release: row.id }, name: row.name,
  by: storedCredits(row.artists).map((credit) => credit.name).join(', ') || row.artist?.artist_name || null, image: picture(row.image_url),
  href: isSpotifyArtistId(row.spotify_id) ? spotifyPage('album', row.spotify_id) : null,
})
const ofReference = (row: ReferenceRow): HallMusic => {
  const kind = MUSIC_KIND[CATEGORY_OF[row.kind]]
  return { kind, key: musicKey(kind, row.spotify_id), pick: { music: row.id }, name: row.name, by: row.artists, image: picture(row.image_url), href: spotifyPage(row.kind, row.spotify_id) }
}

const idsOf = (picks: readonly MusicPick[], name: 'artist' | 'release' | 'music') => picks.flatMap((pick) => (name in pick ? [(pick as Record<string, string>)[name]] : []))

async function rows<T>(what: string, ids: readonly string[], read: (chunk: string[]) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const answers = await Promise.all(idChunks([...new Set(ids)]).map((chunk) => read(chunk)))
  const failed = answers.find((answer) => answer.error)
  if (failed) throw new Error(`Could not load the favorite ${what}`, { cause: failed.error })
  return answers.flatMap((answer) => (answer.data ?? []) as T[])
}

/** What each music pick names, by its key (pickKey). One that names nothing any more is not in it. */
export async function readMusicPicks(supabase: SupabaseClient, picks: Pick<HallPicks, MusicCategory>): Promise<Map<string, HallMusic>> {
  const all = MUSIC_CATEGORIES.flatMap((category) => picks[category])
  if (all.length === 0) return new Map()
  const [artists, releases, references] = await Promise.all([
    rows<ArtistRow>('artists', idsOf(all, 'artist'), (chunk) => supabase.from('artists').select(ARTIST_COLUMNS).in('id', chunk)),
    rows<ReleaseRow>('albums', idsOf(all, 'release'), (chunk) => supabase.from('releases').select(RELEASE_COLUMNS).in('id', chunk)),
    rows<ReferenceRow>('music', idsOf(all, 'music'), (chunk) => supabase.from('music_references').select(REFERENCE_COLUMNS).in('id', chunk)),
  ])
  return new Map([...artists.map(ofArtist), ...releases.map(ofRelease), ...references.map(ofReference)].map((entry) => [pickKey(entry.pick), entry]))
}

/** A release a song can be picked from: its tracks are read when it is opened (/api/releases/[id]/tracks). */
export interface SongSource { id: string; name: string; by: string | null; image: string | null }
export interface MusicResults { entries: HallMusic[]; releases: SongSource[] }

const sourceOf = (row: ReleaseRow): SongSource => { const { name, by, image } = ofRelease(row); return { id: row.id, name, by, image } }
const once = <T extends { key: string }>(entries: T[]) => [...new Map(entries.map((entry) => [entry.key, entry])).values()]
const shownFor = (category: MusicCategory, releases: ReleaseRow[], entries: HallMusic[] = []): MusicResults => category === 'songs'
  ? { entries, releases: releases.slice(0, RESULTS).map(sourceOf) }
  : { entries: once([...releases.filter((row) => isAlbum(row.release_type, row.total_tracks)).map(ofRelease), ...entries]).slice(0, RESULTS), releases: [] }

/** The newest releases of the artists a member has seen: what the editor offers before anything is searched. */
export async function readReleasesOf(supabase: SupabaseClient, artistIds: readonly string[]): Promise<Record<'songs' | 'albums', MusicResults>> {
  const found = await rows<ReleaseRow>('albums', artistIds, (chunk) => supabase.from('releases').select(RELEASE_COLUMNS).in('artist_id', chunk).order('release_date', { ascending: false }).limit(RESULTS * 2))
  const newest = found.sort((a, b) => b.release_date.localeCompare(a.release_date) || a.id.localeCompare(b.id))
  return { songs: shownFor('songs', newest), albums: shownFor('albums', newest) }
}

/** What the application already has under these words: artists by name; songs and albums by their own name or their artist's. */
export async function searchMusic(supabase: SupabaseClient, category: MusicCategory, query: string): Promise<MusicResults> {
  const like = pattern(query)
  const read = async <T>(request: PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> => {
    const { data, error } = await request
    if (error) throw new Error('Could not search the music', { cause: error })
    return (data ?? []) as T[]
  }
  const references = (column: 'name' | 'artists') => read<ReferenceRow>(supabase.from('music_references').select(REFERENCE_COLUMNS).eq('kind', SPOTIFY_OF[category]).ilike(column, like).order('name').limit(RESULTS))
  const artists = read<ArtistRow>(supabase.from('artists').select(ARTIST_COLUMNS).ilike('artist_name', like).order('artist_name').limit(RESULTS))
  if (category === 'artists') {
    const [known, kept] = await Promise.all([artists, references('name')])
    return { entries: once([...kept.map(ofReference), ...known.map(ofArtist)]).sort((a, b) => a.name.localeCompare(b.name)).slice(0, RESULTS), releases: [] }
  }
  const releases = () => supabase.from('releases').select(RELEASE_COLUMNS).order('release_date', { ascending: false }).limit(RESULTS)
  const [byName, byArtist, named, credited] = await Promise.all([
    read<ReleaseRow>(releases().ilike('name', like)),
    artists.then((found) => (found.length === 0 ? [] : read<ReleaseRow>(releases().in('artist_id', found.map((row) => row.id))))),
    references('name'), references('artists'),
  ])
  const found = [...new Map([...byName, ...byArtist].map((row) => [row.id, row])).values()]
  return shownFor(category, found, once([...named, ...credited].map(ofReference)))
}

// ---- Spotify ----

export interface MusicFailure { ok: false; status: number; error: string }
type Found = { name: string; artists: string | null; image: string | null }
type Lookup = { ok: true; value: Found } | MusicFailure
export interface MusicDeps { configured?: boolean; fetchArtist?: typeof getArtist; fetchItem?: typeof getSpotifyItem }

const TIMEOUT_MS = 8000
const KEEP_MS = 60 * 60 * 1000
const KEEP = 300
/** Lookups one member may cause on this server in ten minutes. Eighteen picks are nine links; this leaves room for looking around. */
export const LOOKUPS = 40
const WINDOW_MS = 10 * 60 * 1000
const answered = new Map<string, { until: number; value: Lookup }>()
const running = new Map<string, Promise<Lookup>>()
const asked = new Map<string, number[]>()

/** Test hook: forget every answer and count. */
export function clearMusicLookups() { answered.clear(); running.clear(); asked.clear() }

function mayAsk(member: string, now: number): boolean {
  const recent = (asked.get(member) ?? []).filter((at) => at > now - WINDOW_MS)
  if (recent.length >= LOOKUPS) return false
  if (asked.size > 1000) asked.clear()
  asked.set(member, [...recent, now])
  return true
}

const cut = (value: string, length: number) => value.trim().slice(0, length)

async function askSpotify(kind: SpotifyKind, id: string, deps: MusicDeps): Promise<Lookup> {
  const what = kind === 'track' ? 'song' : kind
  try {
    const signal = AbortSignal.timeout(TIMEOUT_MS)
    const item: Partial<SpotifyItem> = kind === 'artist' ? await (deps.fetchArtist ?? getArtist)(id, signal) : await (deps.fetchItem ?? getSpotifyItem)(kind, id, signal)
    const name = cut(String(item.name ?? ''), 300)
    const artists = kind === 'artist' ? null : cut((item.artists ?? []).map((artist) => artist?.name).filter(Boolean).join(', '), 500)
    if (!name || artists === '') return { ok: false, status: 404, error: `Spotify does not say enough about that ${what}.` }
    if (kind === 'album' && !isAlbum(item.album_type, item.total_tracks)) return { ok: false, status: 400, error: 'That is a single. Choose it under Songs, with the link of the song.' }
    const image = item.images?.[0]?.url
    return { ok: true, value: { name, artists, image: typeof image === 'string' && /^https:\/\/i\.scdn\.co\/image\/[A-Za-z0-9]{1,200}$/.test(image) ? image : null } }
  } catch (error) {
    const { status } = (error ?? {}) as { status?: number }
    if (status === 400 || status === 404) return { ok: false, status: 404, error: `Spotify has no ${what} with that link.` }
    if (status === 429) return { ok: false, status: 429, error: 'Spotify is busy. Try again in a moment.' }
    return { ok: false, status: 502, error: 'Spotify could not be reached. Try again.' }
  }
}

/** One Spotify item, asked for once however many want it, and remembered for an hour; a failure that may pass is asked again. */
async function lookUp(kind: SpotifyKind, id: string, member: string, deps: MusicDeps): Promise<Lookup> {
  const key = `${kind}:${id}`, now = Date.now(), known = answered.get(key)
  if (known && known.until > now) return known.value
  const under = running.get(key)
  if (under) return under
  if (!(deps.configured ?? isSpotifyConfigured)) return { ok: false, status: 503, error: 'Spotify links cannot be read right now.' }
  if (!mayAsk(member, now)) return { ok: false, status: 429, error: 'That was a lot of links at once. Wait a few minutes and try again.' }
  const request = askSpotify(kind, id, deps).then((value) => {
    if (value.ok || value.status === 404 || value.status === 400) {
      if (answered.size >= KEEP) answered.delete(answered.keys().next().value!)
      answered.set(key, { until: Date.now() + KEEP_MS, value })
    }
    return value
  }).finally(() => running.delete(key))
  running.set(key, request)
  return request
}

/** What the application already has for these Spotify ids of one kind: its own artist or release first, then a music reference. */
async function known(supabase: SupabaseClient, category: MusicCategory, ids: readonly string[]): Promise<Map<string, HallMusic>> {
  if (ids.length === 0) return new Map()
  const [references, own] = await Promise.all([
    rows<ReferenceRow>('music', ids, (chunk) => supabase.from('music_references').select(REFERENCE_COLUMNS).eq('kind', SPOTIFY_OF[category]).in('spotify_id', chunk)),
    category === 'artists' ? rows<ArtistRow>('artists', ids, (chunk) => supabase.from('artists').select(ARTIST_COLUMNS).in('spotify_id', chunk)).then((found) => found.map(ofArtist))
      : category === 'albums' ? rows<ReleaseRow>('albums', ids, (chunk) => supabase.from('releases').select(RELEASE_COLUMNS).in('spotify_id', chunk)).then((found) => found.map(ofRelease)) : [],
  ])
  return new Map([...references.map(ofReference), ...own].map((entry) => [entry.key, entry]))
}

/** What a pasted link names, to be looked at before it is chosen. Nothing is written. */
export async function readMusicLink(supabase: SupabaseClient, member: string, category: MusicCategory, link: string, deps: MusicDeps = {}): Promise<{ ok: true; entry: HallMusic } | MusicFailure> {
  const parsed = parseSpotifyLink(link)
  if (!parsed.ok) return { ok: false, status: 400, error: parsed.error }
  const named = CATEGORY_OF[parsed.kind]
  if (named !== category) return { ok: false, status: 400, error: `That is a link to ${A_KIND[named]}. Choose it under ${named[0].toUpperCase()}${named.slice(1)}.` }
  const kind = MUSIC_KIND[category], key = musicKey(kind, parsed.id)
  const own = (await known(supabase, category, [parsed.id])).get(key)
  if (own) return { ok: true, entry: own }
  const answer = await lookUp(parsed.kind, parsed.id, member, deps)
  if (!answer.ok) return answer
  const { name, artists, image } = answer.value
  return { ok: true, entry: { kind, key, pick: { spotify: parsed.id }, name, by: artists, image, href: spotifyPage(parsed.kind, parsed.id) } }
}

/**
 * The picks with everything chosen from Spotify kept: a `spotify` pick becomes the artist or release the application has, or a music reference written
 * from Spotify's own answer. A pick that is then the same as another is left out. Nothing is written when one of them cannot be read.
 */
export async function keepMusicPicks<T extends Partial<HallPicks>>(supabase: SupabaseClient, member: string, choices: T, deps: MusicDeps & { admin?: () => SupabaseClient } = {}): Promise<{ ok: true; choices: T } | MusicFailure> {
  const wanted = MUSIC_CATEGORIES.map((category) => ({ category, ids: (choices[category] ?? []).flatMap((pick) => ('spotify' in pick ? [pick.spotify] : [])) }))
  if (wanted.every(({ ids }) => ids.length === 0)) return { ok: true, choices }
  const picks = new Map<string, MusicPick>()
  const missing: { category: MusicCategory; id: string }[] = []
  for (const { category, ids, own } of await Promise.all(wanted.map(async (want) => ({ ...want, own: await known(supabase, want.category, want.ids) })))) {
    for (const id of ids) {
      const entry = own.get(musicKey(MUSIC_KIND[category], id))
      if (entry) picks.set(`${category}:${id}`, entry.pick)
      else missing.push({ category, id })
    }
  }
  if (missing.length > 0) {
    const answers = await Promise.all(missing.map(({ category, id }) => lookUp(SPOTIFY_OF[category], id, member, deps)))
    const failed = answers.find((answer) => !answer.ok)
    if (failed && !failed.ok) return failed
    const items = missing.map(({ category, id }, index) => {
      const { name, artists, image } = (answers[index] as Extract<Lookup, { ok: true }>).value
      return { kind: SPOTIFY_OF[category], spotify_id: id, name, artists, image_url: image }
    })
    const { data, error } = await (deps.admin ?? createSupabaseAdminClient)().rpc('keep_music_references', { p_items: items })
    if (error) throw new Error('Could not keep the chosen music', { cause: error })
    for (const row of (data ?? []) as { kind: SpotifyKind; spotify_id: string; id: string }[]) picks.set(`${CATEGORY_OF[row.kind]}:${row.spotify_id}`, { music: row.id })
  }
  const kept = Object.fromEntries(MUSIC_CATEGORIES.flatMap((category) => (choices[category]
    ? [[category, [...new Map(choices[category].map((pick) => ('spotify' in pick ? picks.get(`${category}:${pick.spotify}`)! : pick)).map((pick) => [pickKey(pick), pick])).values()]]] : [])))
  return { ok: true, choices: { ...choices, ...kept } }
}

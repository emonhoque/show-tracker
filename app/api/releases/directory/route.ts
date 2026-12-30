import { NextRequest } from 'next/server'
import { z } from 'zod'
import { adminReply, permissionSession } from '@/lib/admin-session.server'
import {
  RELEASE_CATALOG_SORTS, RELEASE_CATALOG_TYPES, RELEASE_DIRECTORY_PAGE_SIZE,
  buildReleaseCatalogRow, matchesReleaseCatalogQuery, releaseMatchesArtist, sortReleaseCatalogRows,
  type ArtistRecordInfo, type RawReleaseRecord, type ReleaseArtistFacet, type ReleaseCatalogPage, type ReleaseCatalogType,
} from '@/lib/release-directory'
import { isSpotifyConfigured } from '@/lib/spotify'

// MAINT-22 (AC-04): the generalized release catalog directory, for whoever may manage releases. Read-only, on the person's own session
// (401/403 before any DB read, private no-store), uses existing stored tables (public.releases + public.artists)
// under RLS with no new migration and zero Spotify API calls.

export const dynamic = 'force-dynamic'

const PAGE = 1000
const MAX_PAGES = 20

const querySchema = z.strictObject({
  search: z.string().trim().max(100).optional(),
  type: z.enum(RELEASE_CATALOG_TYPES).default('all'),
  year: z.string().regex(/^\d{4}$/).optional(),
  artist_id: z.string().uuid().optional(),
  issues: z.enum(['all', 'only']).default('all'),
  sort: z.enum(RELEASE_CATALOG_SORTS).default('newest'),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
  limit: z.coerce.number().int().min(1).max(100).default(RELEASE_DIRECTORY_PAGE_SIZE),
})

const ARTIST_COLUMNS = 'id, slug, artist_name, disambiguation, spotify_id, spotify_url, is_active, last_checked'
const RELEASE_COLUMNS =
  'id, artist_id, spotify_id, name, release_type, release_date, spotify_url, image_url, total_tracks, created_at, artists, apple_music_id, apple_music_url, apple_music_kind'

async function readPaged<T>(
  fetchPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { code?: string } | null }>,
): Promise<{ rows: T[]; error: { code?: string } | null }> {
  const rows: T[] = []
  for (let page = 0; page < MAX_PAGES; page++) {
    const { data, error } = await fetchPage(page * PAGE, page * PAGE + PAGE - 1)
    if (error) return { rows: [], error }
    const batch = data ?? []
    rows.push(...batch)
    if (batch.length < PAGE) break
  }
  return { rows, error: null }
}

export async function GET(request: NextRequest) {
  try {
    const session = await permissionSession('releases.manage')
    if (!session.ok) return session.response

    const params = new URL(request.url).searchParams
    const parsed = querySchema.safeParse({
      search: params.get('search') ?? undefined,
      type: params.get('type') ?? undefined,
      year: params.get('year') || undefined,
      artist_id: params.get('artist_id') || undefined,
      issues: params.get('issues') ?? undefined,
      sort: params.get('sort') ?? undefined,
      offset: params.get('offset') ?? undefined,
      limit: params.get('limit') ?? undefined,
    })
    if (!parsed.success) return adminReply({ error: 'Invalid filter' }, 400)

    const { supabase } = session
    const [artistRes, releaseRes] = await Promise.all([
      readPaged<ArtistRecordInfo>((from, to) =>
        supabase.from('artists').select(ARTIST_COLUMNS).order('artist_name', { ascending: true }).order('id', { ascending: true }).range(from, to),
      ),
      readPaged<RawReleaseRecord>((from, to) =>
        supabase.from('releases').select(RELEASE_COLUMNS).order('release_date', { ascending: false }).order('id', { ascending: true }).range(from, to),
      ),
    ])

    const failure = artistRes.error ?? releaseRes.error
    if (failure) {
      if (failure.code === '42501') return adminReply({ error: 'You don’t have permission to manage releases.' }, 403)
      console.error('Error reading the release catalog:', failure.code ?? 'unexpected')
      return adminReply({ error: 'Could not load releases. Try again.' }, 500)
    }

    const artistsById = new Map<string, ArtistRecordInfo>()
    const artistsBySpotifyId = new Map<string, ArtistRecordInfo>()
    for (const artist of artistRes.rows) {
      artistsById.set(artist.id, artist)
      if (artist.spotify_id) artistsBySpotifyId.set(artist.spotify_id, artist)
    }

    const allRows = releaseRes.rows.map((raw) => buildReleaseCatalogRow(raw, artistsById, artistsBySpotifyId))

    const yearsSet = new Set<string>()
    const typeCounts: Record<ReleaseCatalogType, number> = { all: allRows.length, album: 0, single: 0, ep: 0, compilation: 0 }
    let inconsistencyTotal = 0
    const releaseCountByArtist = new Map<string, number>()

    for (const row of allRows) {
      if (/^\d{4}/.test(row.release_date)) yearsSet.add(row.release_date.slice(0, 4))
      if (row.release_type === 'album' || row.release_type === 'single' || row.release_type === 'ep' || row.release_type === 'compilation') {
        typeCounts[row.release_type] += 1
      }
      if (row.inconsistencies.length > 0) inconsistencyTotal += 1
      const creditedArtists = new Set<string>()
      if (row.artist_id) creditedArtists.add(row.artist_id)
      for (const credit of row.credits) {
        if (credit.artist_id) creditedArtists.add(credit.artist_id)
      }
      for (const aid of creditedArtists) {
        releaseCountByArtist.set(aid, (releaseCountByArtist.get(aid) ?? 0) + 1)
      }
    }

    const artistFilterTarget = parsed.data.artist_id ? artistsById.get(parsed.data.artist_id) ?? null : null
    const filtered = allRows.filter((row) => {
      if (parsed.data.type !== 'all' && row.release_type !== parsed.data.type) return false
      if (parsed.data.year && !row.release_date.startsWith(parsed.data.year)) return false
      if (parsed.data.artist_id) {
        if (!artistFilterTarget) return false
        if (!releaseMatchesArtist(row, artistFilterTarget.id, artistFilterTarget.spotify_id)) return false
      }
      if (parsed.data.issues === 'only' && row.inconsistencies.length === 0) return false
      if (parsed.data.search && !matchesReleaseCatalogQuery(row, parsed.data.search)) return false
      return true
    })

    const sorted = sortReleaseCatalogRows(filtered, parsed.data.sort)
    const paged = sorted.slice(parsed.data.offset, parsed.data.offset + parsed.data.limit)

    const artistFacets: ReleaseArtistFacet[] = artistRes.rows
      .filter((a) => a.is_active === true || (releaseCountByArtist.get(a.id) ?? 0) > 0)
      .map((a) => ({
        id: a.id,
        slug: a.slug,
        artist_name: a.artist_name,
        disambiguation: a.disambiguation,
        spotify_id: a.spotify_id,
        spotify_url: a.spotify_url,
        is_active: a.is_active === true,
        last_checked: a.last_checked,
        release_count: releaseCountByArtist.get(a.id) ?? 0,
      }))

    const trackedArtists = artistRes.rows.filter((a) => a.is_active === true && Boolean(a.spotify_id))
    const checkedTimes = trackedArtists
      .map((a) => a.last_checked)
      .filter((ts): ts is string => Boolean(ts))
      .sort()

    const payload: ReleaseCatalogPage = {
      releases: paged,
      total: sorted.length,
      total_all: allRows.length,
      offset: parsed.data.offset,
      limit: parsed.data.limit,
      years: [...yearsSet].sort((a, b) => b.localeCompare(a)),
      type_counts: typeCounts,
      inconsistency_total: inconsistencyTotal,
      artists: artistFacets,
      spotify: {
        configured: isSpotifyConfigured,
        total_artists: artistRes.rows.length,
        tracked_artists: trackedArtists.length,
        checked_artists: checkedTimes.length,
        newest_check: checkedTimes.at(-1) ?? null,
        oldest_check: checkedTimes[0] ?? null,
      },
    }

    return adminReply(payload)
  } catch (error) {
    console.error('Error in GET /api/releases/directory:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Internal server error' }, 500)
  }
}

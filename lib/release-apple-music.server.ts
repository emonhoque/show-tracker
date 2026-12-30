import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { APPLE_MUSIC_ID } from '@/lib/apple-music'
import { storedCredits } from '@/lib/release-catalog'
import {
  appleReleaseLinkMatches, decideMatch, keepBetter, parseAppleMusicReleaseUrl, releaseQueries,
  type AppleReleaseCandidate, type AppleReleaseQuery, type MatchableRelease, type MatchDecision,
} from '@/lib/apple-music-release'
import {
  claimForWorker, claimThrough, createAppleMusicClient, lookupAppleRelease, queryAppleReleases,
  type AppleFailure, type AppleRequestKind, type AppleResult, type ClaimSlot,
} from '@/lib/apple-music.server'

// MAINT-21: everything that turns Apple's answers into stored release links. One gathering routine serves the scheduled
// worker, the administrator's "Run a batch now" and the Release Management search, so all three judge candidates the same
// way (lib/apple-music-release.ts) and spend the same shared request budget (MIG-051). Apple Music is strictly
// non-blocking: nothing here is called by a member page, a Spotify refresh, a notification or Discord, and a failure only
// ever leaves a release unlinked and due again later.

type Query = (query: AppleReleaseQuery, kind: AppleRequestKind, claim: ClaimSlot, options?: { fresh?: boolean }) => Promise<AppleResult<AppleReleaseCandidate[]>>

export interface GatherOptions {
  query?: Query
  kind: AppleRequestKind
  claim: ClaimSlot
  fresh?: boolean
  /** Catalog answers already fetched in this run, by Apple artist id (one lookup serves every release of that artist). */
  catalog?: Map<string, AppleReleaseCandidate[]>
  /** Asked before each request; false stops gathering (the run is out of time). */
  canSend?: () => boolean
  /** Stop at the first query that yields a clear match (the worker); the administrator's search asks every query. */
  stopAtMatch?: boolean
}

export type GatherResult =
  | { status: 'decided'; decision: MatchDecision; requests: number }
  | { status: 'failed'; failure: AppleFailure; decision: MatchDecision; requests: number }
  | { status: 'interrupted'; requests: number }

/**
 * Asks Apple about one release, query by query (lib/apple-music-release.ts releaseQueries), and decides. A failed request
 * makes the whole result "failed" unless a clear match was already found; a budget or rate-limit refusal is returned as
 * the failure so the worker can stop the run.
 */
export async function gatherReleaseCandidates(release: MatchableRelease, options: GatherOptions): Promise<GatherResult> {
  const query = options.query ?? queryAppleReleases
  const found = new Map<string, AppleReleaseCandidate>()
  let requests = 0
  let failure: AppleFailure | null = null
  const decide = () => decideMatch(release, [...found.values()])
  for (const next of releaseQueries(release)) {
    let candidates: AppleReleaseCandidate[] | undefined
    if (next.type === 'catalog') candidates = options.catalog?.get(next.artistId)
    if (!candidates) {
      if (options.canSend && !options.canSend()) return { status: 'interrupted', requests }
      const result = await query(next, options.kind, options.claim, { fresh: options.fresh })
      // A refused claim (budget) sent nothing; any other answer or failure cost one request.
      if (!(result.ok && result.cached) && !(!result.ok && result.status !== 502)) requests++
      if (!result.ok) {
        failure = result
        // A refused budget or Apple's rate limit ends the gathering at once; other failures try the remaining queries.
        if (result.status === 429 || result.status === 503) break
        continue
      }
      candidates = result.value
      if (next.type === 'catalog') options.catalog?.set(next.artistId, candidates)
    }
    for (const candidate of candidates) keepBetter(found, candidate)
    if (options.stopAtMatch && decide().decision === 'match') break
  }
  const decision = decide()
  if (failure && decision.decision !== 'match') return { status: 'failed', failure, decision, requests }
  return { status: 'decided', decision, requests }
}

// ---- The worker -------------------------------------------------------------------------------------------------------------

export const RELEASE_WORKER = {
  /** Releases claimed per run. A run spends about one to two requests each, and the background share is 8 a minute. */
  batch: 8,
  /** The claim lease; longer than the longest run, so a crashed run's claims expire on their own. */
  leaseSeconds: 120,
  /** A run stops starting new requests after this long (the route's maxDuration is 60 s; one request may take 12.4 s). */
  budgetMs: 40_000,
  /** The longest wait for a budget slot inside a run before it stops with "budget". */
  maxSlotWaitSeconds: 8,
} as const

const itemSchema = z.object({
  release_id: z.string().uuid(),
  claim: z.string().uuid(),
  name: z.string(),
  release_type: z.string().nullable(),
  release_date: z.string(),
  total_tracks: z.number().int().nullable(),
  artists: z.unknown(),
  artist_name: z.string().nullable(),
  apple_artists: z.array(z.string().regex(APPLE_MUSIC_ID)).catch([]),
})
const beginSchema = z.union([
  z.object({ status: z.literal('disabled') }),
  z.object({ status: z.literal('busy'), until: z.string().nullable().optional() }),
  z.object({ status: z.literal('started'), run: z.number().int(), items: z.array(itemSchema) }),
])

export interface RunSummary {
  status: 'disabled' | 'busy' | 'finished' | 'error'
  run?: number
  claimed?: number
  linked?: number
  unmatched?: number
  ambiguous?: number
  failed?: number
  stale?: number
  unprocessed?: number
  requests?: number
  stop?: 'done' | 'time' | 'budget' | 'rate_limited' | 'error'
}

interface WorkerDeps {
  query?: Query
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  claim?: ClaimSlot
  budgetMs?: number
}

/**
 * One bounded run of automatic matching: claim due releases (MIG-051 decides which and in what order), ask Apple for each,
 * record each outcome, give back what was not reached, and finish. `supabase` must be the service-role client: it is
 * created only after the cron secret (scheduled) or the administrator check (administrator) has passed. Never throws.
 */
export async function runReleaseMatching(supabase: SupabaseClient, trigger: 'scheduled' | 'administrator', startedBy: string | null, deps: WorkerDeps = {}): Promise<RunSummary> {
  const now = deps.now ?? Date.now
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const started = now()
  const budgetMs = deps.budgetMs ?? RELEASE_WORKER.budgetMs
  const timeLeft = () => budgetMs - (now() - started)

  const begin = await supabase.rpc('apple_music_release_worker_begin', {
    p_trigger: trigger, p_limit: RELEASE_WORKER.batch, p_lease_seconds: RELEASE_WORKER.leaseSeconds, p_started_by: startedBy,
  })
  if (begin.error) {
    console.error('Apple Music release matching could not start:', begin.error.code ?? 'unknown')
    return { status: 'error' }
  }
  const parsed = beginSchema.safeParse(begin.data)
  if (!parsed.success) {
    console.error('Apple Music release matching: unexpected start answer')
    return { status: 'error' }
  }
  if (parsed.data.status !== 'started') return { status: parsed.data.status }
  const { run, items } = parsed.data

  // The background claim, waiting briefly for a slot when the run still has time; a penalty claim means Apple refused us.
  const rawClaim = deps.claim ?? claimForWorker(supabase)
  let rateLimited = false
  const claim: ClaimSlot = async (kind) => {
    if (kind === 'penalty') { rateLimited = true; return rawClaim('penalty') }
    let wait = await rawClaim(kind)
    if (wait !== null && wait > 0 && wait <= RELEASE_WORKER.maxSlotWaitSeconds && timeLeft() - wait * 1000 > 13_000) {
      await sleep(wait * 1000)
      wait = await rawClaim(kind)
    }
    return wait
  }

  const summary = { linked: 0, unmatched: 0, ambiguous: 0, failed: 0, stale: 0 }
  const catalog = new Map<string, AppleReleaseCandidate[]>()
  const unprocessed: Array<{ release_id: string; claim: string }> = []
  let requests = 0
  let stop: NonNullable<RunSummary['stop']> = 'done'
  const record = async (item: z.infer<typeof itemSchema>, outcome: 'matched' | 'unmatched' | 'ambiguous' | 'failed', link?: AppleReleaseCandidate) => {
    const { data, error } = await supabase.rpc('apple_music_release_worker_record', {
      p_run: run, p_release_id: item.release_id, p_claim: item.claim, p_outcome: outcome,
      p_id: link?.id ?? null, p_url: link?.url ?? null, p_kind: link?.kind ?? null,
    })
    if (error) throw new Error(`record:${error.code ?? 'unknown'}`)
    if (data === 'linked') summary.linked++
    else if (data === 'stale') summary.stale++
    else if (data === 'invalid' || outcome === 'failed') summary.failed++
    else if (outcome === 'ambiguous') summary.ambiguous++
    else summary.unmatched++
  }

  let index = 0
  try {
    for (; index < items.length; index++) {
      const item = items[index]
      if (stop !== 'done') break
      if (timeLeft() < 13_000) { stop = 'time'; break }
      const result = await gatherReleaseCandidates(item, {
        query: deps.query, kind: 'background', claim, fresh: true, catalog, stopAtMatch: true,
        canSend: () => timeLeft() >= 13_000,
      })
      requests += result.requests
      if (result.status === 'interrupted') { stop = 'time'; break }
      if (result.status === 'failed') {
        if (result.failure.status === 429) {
          // Out of budget or rate limited by Apple: this release was not really searched; give it back untouched.
          stop = rateLimited ? 'rate_limited' : 'budget'
          break
        }
        await record(item, 'failed')
        continue
      }
      const { decision } = result
      if (decision.decision === 'match' && appleReleaseLinkMatches(decision.best.candidate.url, decision.best.candidate.id, decision.best.candidate.kind)) {
        await record(item, 'matched', decision.best.candidate)
      } else {
        await record(item, decision.decision === 'ambiguous' ? 'ambiguous' : 'unmatched')
      }
    }
  } catch (error) {
    console.error('Apple Music release matching stopped:', error instanceof Error ? error.message : 'unexpected')
    stop = 'error'
  }
  for (const item of items.slice(index)) unprocessed.push({ release_id: item.release_id, claim: item.claim })

  const finish = await supabase.rpc('apple_music_release_worker_finish', { p_run: run, p_unprocessed: unprocessed, p_requests: requests, p_stop: stop })
  if (finish.error) console.error('Apple Music release matching could not finish cleanly:', finish.error.code ?? 'unknown')
  return { status: 'finished', run, claimed: items.length, ...summary, unprocessed: unprocessed.length, requests, stop }
}

/**
 * One line in the shared list of scheduled runs, written after the run. The worker's own lease and history stay in charge: a
 * line that cannot be written is logged and changes nothing.
 */
export async function recordMatchingRun(supabase: SupabaseClient, started: Date, run: RunSummary): Promise<void> {
  const failed = run.status === 'error' || run.stop === 'error'
  const skipped = run.status === 'disabled' || run.status === 'busy'
  const { linked = 0, unmatched = 0, ambiguous = 0, failed: failures = 0, unprocessed = 0, requests = 0 } = run
  const now = new Date().toISOString()
  const { error } = await supabase.from('job_runs').insert({
    job: 'apple-music-releases', status: failed ? 'failed' : skipped ? 'skipped' : 'succeeded',
    started_at: started.toISOString(), lease_until: now, finished_at: now,
    summary: skipped ? {} : { linked, unmatched, ambiguous, failed: failures, given_back: unprocessed, requests },
    error_code: failed ? (run.status === 'error' ? 'not_started' : 'stopped_by_error') : skipped ? (run.status === 'busy' ? 'busy' : 'switched_off') : null,
  })
  if (error) console.error('Apple Music release matching: the run could not be listed:', error.code ?? 'unknown')
}

// ---- Release Management (administrator) --------------------------------------------------------------------------------------

export interface ReleaseForMatching extends MatchableRelease {
  id: string
  apple_music_id: string | null
}

/** The release with what matching needs, read on the administrator's own session (members' read access to catalog rows). */
export async function readReleaseForMatching(supabase: SupabaseClient, releaseId: string): Promise<{ ok: true; release: ReleaseForMatching } | { ok: false; status: number; error: string }> {
  const { data, error } = await supabase.from('releases')
    .select('id, name, release_type, release_date, total_tracks, artists, artist_id, apple_music_id')
    .eq('id', releaseId).maybeSingle()
  if (error) return { ok: false, status: 500, error: 'Could not read the release. Try again.' }
  if (!data) return { ok: false, status: 404, error: 'Release not found.' }
  const row = data as { id: string; name: string; release_type: string | null; release_date: string; total_tracks: number | null; artists: unknown; artist_id: string | null; apple_music_id: string | null }

  // The Show Tracker artists on the release: the recording artist and every credited artist we track by Spotify ID.
  const spotifyIds = storedCredits(row.artists).flatMap((credit) => credit.spotifyId ? [credit.spotifyId] : [])
  const [recording, credited] = await Promise.all([
    row.artist_id ? supabase.from('artists').select('artist_name, apple_music_artist_id').eq('id', row.artist_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
    spotifyIds.length ? supabase.from('artists').select('apple_music_artist_id').in('spotify_id', spotifyIds).not('apple_music_artist_id', 'is', null) : Promise.resolve({ data: [], error: null }),
  ])
  // A failed read only loses the strongest artist evidence; names still match.
  if (recording.error || credited.error) console.error('Could not read linked Apple Music artists:', (recording.error ?? credited.error)?.code ?? 'unexpected')
  const recordingRow = recording.data as { artist_name: string; apple_music_artist_id: string | null } | null
  const appleArtists = [recordingRow?.apple_music_artist_id, ...((credited.data ?? []) as Array<{ apple_music_artist_id: string | null }>).map((a) => a.apple_music_artist_id)]
    .filter((id): id is string => typeof id === 'string' && APPLE_MUSIC_ID.test(id))
  return {
    ok: true,
    release: {
      id: row.id, name: row.name, release_type: row.release_type, release_date: row.release_date, total_tracks: row.total_tracks,
      artists: row.artists, artist_name: recordingRow?.artist_name ?? null, apple_music_id: row.apple_music_id,
      apple_artists: [...new Set(appleArtists)],
    },
  }
}

/** The administrator's search: every query, interactive budget, today's answers. The candidates come back scored. */
export async function searchReleaseCandidates(supabase: SupabaseClient, release: ReleaseForMatching, deps: { query?: Query } = {}) {
  return gatherReleaseCandidates(release, { query: deps.query, kind: 'interactive', claim: claimThrough(supabase), fresh: true })
}

export const releaseLinkSchema = z.union([
  z.strictObject({ url: z.string().max(500), expected_apple_music_id: z.string().regex(APPLE_MUSIC_ID).nullable() }),
  z.strictObject({ apple_music_id: z.string().regex(APPLE_MUSIC_ID), kind: z.enum(['album', 'song']), expected_apple_music_id: z.string().regex(APPLE_MUSIC_ID).nullable() }),
  z.strictObject({ unlink: z.literal(true), searches: z.enum(['allow', 'disable']), expected_apple_music_id: z.string().regex(APPLE_MUSIC_ID) }),
  z.strictObject({ search_disabled: z.boolean() }),
])
export type ReleaseLinkRequest = z.infer<typeof releaseLinkSchema>

export interface ReleaseAppleState {
  apple_music_id: string | null
  apple_music_url: string | null
  apple_music_kind: 'album' | 'song' | null
  link_method: 'automatic' | 'manual' | null
  search_disabled: boolean
}
export type ReleaseLinkResult =
  | { ok: true; outcome: string; state: ReleaseAppleState; apple_name?: string }
  | { ok: false; status: number; error: string; retry_after?: number }

type LinkFail = Extract<ReleaseLinkResult, { ok: false }>
const fail = (status: number, error: string, extra: Partial<LinkFail> = {}): LinkFail => ({ ok: false, status, error, ...extra })

/**
 * Link, change, unlink, or switch searching for one release, on the administrator's own session (the database functions
 * check the administrator again, compare against the link the administrator saw, and audit the change). A pasted link is
 * parsed, never requested; the identifier, from a link or a chosen candidate, is verified with Apple's fixed lookup
 * before anything is stored, so a failed attempt never replaces an existing link.
 */
export async function setReleaseAppleMusic(supabase: SupabaseClient, releaseId: string, request: ReleaseLinkRequest, deps: { lookup?: typeof lookupAppleRelease } = {}): Promise<ReleaseLinkResult> {
  const lookup = deps.lookup ?? lookupAppleRelease
  let appleName: string | undefined
  let data: unknown
  let error: { code?: string } | null
  if ('search_disabled' in request) {
    ({ data, error } = await supabase.rpc('set_release_apple_music_search', { p_release_id: releaseId, p_disabled: request.search_disabled }))
  } else if ('unlink' in request) {
    ({ data, error } = await supabase.rpc('set_release_apple_music', {
      p_release_id: releaseId, p_id: null, p_url: null, p_kind: null, p_expected_id: request.expected_apple_music_id,
      p_search_disabled: request.searches === 'disable',
    }))
  } else {
    let id: string
    let kind: 'album' | 'song'
    let storefront = 'us'
    if ('url' in request) {
      const parsed = parseAppleMusicReleaseUrl(request.url)
      if (!parsed.ok) return fail(400, parsed.error)
      ;({ id, kind, storefront } = parsed)
    } else {
      ({ apple_music_id: id, kind } = request)
    }
    const found = await lookup(id, kind, storefront, claimThrough(supabase))
    if (!found.ok) return fail(found.status, found.error, found.retry_after ? { retry_after: found.retry_after } : {})
    if (!found.value) {
      return fail(400, kind === 'song'
        ? 'Apple Music has no song with that number in that storefront. Nothing was changed.'
        : 'Apple Music has no album, single or EP with that number in that storefront. It may be an artist or playlist link. Nothing was changed.')
    }
    appleName = found.value.name
    ;({ data, error } = await supabase.rpc('set_release_apple_music', {
      p_release_id: releaseId, p_id: found.value.id, p_url: found.value.url, p_kind: found.value.kind,
      p_expected_id: request.expected_apple_music_id, p_search_disabled: false,
    }))
  }
  if (error) {
    if (error.code === '42501') return fail(403, 'You don’t have permission to change release links.')
    console.error('Error saving the release Apple Music link:', error.code ?? 'unknown')
    return fail(500, 'Could not save the release. Try again.')
  }
  const result = data as { status?: string } | null
  switch (result?.status) {
    case 'linked': case 'unlinked': case 'updated': case 'unchanged': break
    case 'stale': return fail(409, 'This release changed since you opened it. Reload and try again.')
    case 'not_found': return fail(404, 'Release not found.')
    default: return fail(400, 'That Apple Music link could not be saved. Nothing was changed.')
  }
  const state = await readReleaseAppleState(supabase, releaseId)
  if (!state) return fail(500, 'The change was saved but the release could not be read back. Reload the page.')
  return { ok: true, outcome: result.status, state, ...(appleName ? { apple_name: appleName } : {}) }
}

async function readReleaseAppleState(supabase: SupabaseClient, releaseId: string): Promise<ReleaseAppleState | null> {
  const { data, error } = await supabase.rpc('admin_release_apple_music', { p_filter: { release_id: releaseId } })
  if (error || !data) return null
  const row = (data as { releases?: Array<Record<string, unknown>> }).releases?.[0]
  if (!row) return null
  return {
    apple_music_id: (row.apple_music_id as string | null) ?? null,
    apple_music_url: (row.apple_music_url as string | null) ?? null,
    apple_music_kind: (row.apple_music_kind as 'album' | 'song' | null) ?? null,
    link_method: (row.link_method as 'automatic' | 'manual' | null) ?? null,
    search_disabled: row.search_disabled === true,
  }
}

/** A worker client for tests and the routes: the shared Apple client by default. */
export const releaseAppleClient = (deps: Parameters<typeof createAppleMusicClient>[0] = {}) => createAppleMusicClient(deps)

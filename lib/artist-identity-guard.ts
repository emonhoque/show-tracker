import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import {
  blockingCandidates, classifyCandidates, type IdentityCandidate, type IdentityCandidateSource,
} from '@/lib/artist-identity-match'
import { decideArtwork } from '@/lib/artist-spotify'
import { isSpotifyImageUrl } from '@/lib/entities'

// WP-02 (B-91, MIG-053): the one server function every creation path uses when it is about to create an artist identity
// that carries a Spotify profile. The server finds the candidates itself (never from the client), a member must choose
// ("this is a different artist") before a possible duplicate is created, and only an administrator may link the Spotify
// profile to an existing manual artist. The database refuses the same writes from a member's own session (the
// artists_guard_spotify_identity trigger), so this module is the permitted path, not the only protection.

export const choiceRequiredStatus = 409

/** What the person chose. `link` is administrator-only; a member who sends it gets 403 from the route. */
export const identityDecisionSchema = z.strictObject({
  decision: z.enum(['separate', 'link']),
  /** The candidate ids the person saw. Every same-name candidate the server finds now must be in this list. */
  acknowledged: z.array(z.string().uuid()).max(50).default([]),
  /** For `link`: the existing artist to associate with the Spotify profile. */
  link_artist_id: z.string().uuid().optional(),
})
export type IdentityDecision = z.infer<typeof identityDecisionSchema>

export type Role = 'member' | 'administrator'

export type GuardOutcome =
  | { kind: 'proceed'; candidates: IdentityCandidate[] }
  | { kind: 'choice_required'; candidates: IdentityCandidate[] }
  | { kind: 'separate'; candidates: IdentityCandidate[] }
  | { kind: 'link'; target: IdentityCandidate; candidates: IdentityCandidate[] }
  | { kind: 'forbidden' }

/**
 * Pure decision logic: what to do with these candidates, this decision and this role. Only same-name candidates block;
 * close-name candidates are shown but never required. A decision that no longer fits what the server found now (a
 * candidate appeared since the person looked) asks again rather than creating anything.
 */
export function evaluateDecision(candidates: IdentityCandidate[], decision: IdentityDecision | undefined, role: Role): GuardOutcome {
  const blocking = blockingCandidates(candidates)
  if (decision?.decision === 'link' && role !== 'administrator') return { kind: 'forbidden' }
  if (blocking.length === 0) return { kind: 'proceed', candidates }
  if (!decision) return { kind: 'choice_required', candidates }
  if (decision.decision === 'link') {
    const target = candidates.find((c) => c.id === decision.link_artist_id)
    return target ? { kind: 'link', target, candidates } : { kind: 'choice_required', candidates }
  }
  const seen = new Set(decision.acknowledged)
  return blocking.every((c) => seen.has(c.id)) ? { kind: 'separate', candidates } : { kind: 'choice_required', candidates }
}

const SCAN_PAGE = 1000
const SCAN_PAGES = 5

/**
 * Existing identities without a Spotify profile that may be the same act as `name`, with how many shows each is on.
 * Read on the caller's own session (every identity is readable by members). A failed read throws: the guard must not
 * silently let a creation through because it could not look.
 */
export async function findIdentityCandidates(reader: SupabaseClient, name: string): Promise<IdentityCandidate[]> {
  const unlinked: IdentityCandidateSource[] = []
  let complete = false
  for (let page = 0; page < SCAN_PAGES; page++) {
    const { data, error } = await reader
      .from('artists')
      .select('id, slug, artist_name, disambiguation')
      .is('spotify_id', null)
      .order('id', { ascending: true })
      .range(page * SCAN_PAGE, page * SCAN_PAGE + SCAN_PAGE - 1)
    if (error) throw new Error(`identity candidates unavailable (${error.code ?? 'unexpected'})`)
    const rows = (data ?? []) as IdentityCandidateSource[]
    unlinked.push(...rows)
    if (rows.length < SCAN_PAGE) { complete = true; break }
  }
  // Fail closed: a scan that stopped at its page limit has not looked at every identity, so it cannot certify that no
  // same-name artist exists. Refusing is safer than silently letting a creation through.
  if (!complete) throw new Error('identity candidates unavailable (too many unlinked identities to check)')
  const candidates = classifyCandidates(unlinked, name).slice(0, 20)
  if (candidates.length === 0) return candidates
  const { data, error } = await reader.from('show_lineup').select('artist_id').in('artist_id', candidates.map((c) => c.id))
  if (error) throw new Error(`identity candidates unavailable (${error.code ?? 'unexpected'})`)
  const counts = new Map<string, number>()
  for (const row of (data ?? []) as Array<{ artist_id: string }>) counts.set(row.artist_id, (counts.get(row.artist_id) ?? 0) + 1)
  return candidates.map((c) => ({ ...c, lineup_count: counts.get(c.id) ?? 0 }))
}

/** Administrator status, read with the retained secret-key client (app_admins has no member grant). */
export async function isAdministrator(catalog: SupabaseClient, userId: string): Promise<boolean> {
  const { data } = await catalog.from('app_admins').select('user_id').eq('user_id', userId).maybeSingle()
  return Boolean(data)
}

/** The body of a 409: what the dialog shows. */
export const choiceRequiredBody = (candidates: IdentityCandidate[], role: Role) => ({
  code: 'choice_required' as const,
  error: 'An artist with this name may already exist. Choose how to continue.',
  /** Whether this person may offer "Use this artist" (administrators only; the server refuses it for anyone else). */
  can_link: role === 'administrator',
  candidates: candidates.map(({ id, artist_name, disambiguation, slug, tier, lineup_count }) =>
    ({ id, artist_name, disambiguation, slug: slug ?? null, tier, lineup_count })),
})

export interface IdentityRow {
  artist_name: string
  disambiguation?: string | null
  spotify_id: string
  spotify_url: string
  image_url?: string | null
  genres?: string[] | null
  popularity?: number | null
  followers_count?: number | null
  created_by?: string | null
  is_active: boolean
}

export type CreateResult<T> =
  | { kind: 'created'; artist: T; decisionId: string | null }
  | { kind: 'linked'; artist: T }
  | { kind: 'choice_required'; candidates: IdentityCandidate[] }
  | { kind: 'forbidden' }
  | { kind: 'failed'; error: { code?: string; message?: string } }

interface CreateInput {
  /** The person's own session: reads the candidates and, for `link`, runs the administrator function as them. */
  userClient: SupabaseClient
  /** The secret-key client with the audit actor named. Used only after the session check, for the creation itself. */
  catalog: SupabaseClient
  userId: string
  role: Role
  row: IdentityRow
  decision: IdentityDecision | undefined
  /** Columns returned for the created or linked artist. */
  select: string
}

/**
 * Create an artist identity that carries a Spotify profile, or ask the person to choose first.
 *   no same-name candidate -> insert (tracked or not as `row.is_active` says);
 *   same-name candidates, no decision -> create nothing, `choice_required`;
 *   `separate` -> create the identity and its decision record in one transaction (public.create_artist_with_decision);
 *   `link` (administrator) -> associate the profile with the chosen existing artist (public.link_artist_spotify), create nothing.
 */
export async function createSpotifyIdentity<T = Record<string, unknown>>(input: CreateInput): Promise<CreateResult<T>> {
  const { userClient, catalog, userId, role, row, decision, select } = input
  const candidates = await findIdentityCandidates(userClient, row.artist_name)
  const outcome = evaluateDecision(candidates, decision, role)
  if (outcome.kind === 'forbidden') return { kind: 'forbidden' }
  if (outcome.kind === 'choice_required') return { kind: 'choice_required', candidates: outcome.candidates }

  const read = async (id: string) => {
    const { data, error } = await catalog.from('artists').select(select).eq('id', id).single()
    return { data: data as unknown as T | null, error }
  }

  if (outcome.kind === 'proceed') {
    const { data, error } = await catalog.from('artists').insert(row).select(select).single()
    if (error || !data) return { kind: 'failed', error: error ?? { message: 'No row returned' } }
    return { kind: 'created', artist: data as unknown as T, decisionId: null }
  }

  if (outcome.kind === 'separate') {
    const { data, error } = await catalog.rpc('create_artist_with_decision', {
      p_artist: row, p_actor: userId, p_role: role, p_candidates: snapshot(outcome.candidates),
    })
    const created = data as { artist_id?: string; decision_id?: string } | null
    if (error || !created?.artist_id) return { kind: 'failed', error: error ?? { message: 'No identity was created' } }
    const { data: artist, error: readError } = await read(created.artist_id)
    if (readError || !artist) return { kind: 'failed', error: readError ?? { message: 'Created identity not readable' } }
    return { kind: 'created', artist, decisionId: created.decision_id ?? null }
  }

  // link: the administrator function runs on the administrator's own session (it checks private.is_admin() itself).
  const target = outcome.target
  const { data: current, error: currentError } = await catalog.from('artists').select('id, spotify_id, image_url').eq('id', target.id).maybeSingle()
  if (currentError || !current) return { kind: 'failed', error: currentError ?? { code: 'P0002', message: 'Artist not found' } }
  // Stale candidate: it was unlinked when the server listed it. If it has a Spotify profile now, someone linked it in the
  // meantime; ask again with a fresh list rather than replacing their link.
  if (current.spotify_id) return { kind: 'choice_required', candidates: await findIdentityCandidates(userClient, row.artist_name) }
  const spotifyImage = isSpotifyImageUrl(row.image_url) ? row.image_url : null
  const artwork = decideArtwork((current.image_url as string | null) ?? null, spotifyImage, false)
  const { data: linkResult, error: linkError } = await userClient.rpc('link_artist_spotify', {
    p_artist_id: target.id,
    p_spotify_id: row.spotify_id,
    // Always null: a candidate is an identity WITHOUT a Spotify profile. The function checks this under a row lock, so a
    // link made between the read above and this call is reported as stale instead of being overwritten.
    p_expected_spotify_id: null,
    p_expected_image_url: (current.image_url as string | null) ?? null,
    p_image_url: artwork.image_url ?? null,
    p_candidates: snapshot(outcome.candidates),
  })
  if (linkError) return { kind: 'failed', error: linkError }
  const status = (linkResult as { status?: string } | null)?.status
  // The artist changed between the check and the function (linked or re-imaged by someone else): the list is stale.
  if (status === 'stale') return { kind: 'choice_required', candidates: await findIdentityCandidates(userClient, row.artist_name) }
  if (status !== 'linked') return { kind: 'failed', error: { code: status === 'conflict' ? '23505' : '22023', message: `link ${status ?? 'failed'}` } }
  const { data: artist, error: readError } = await read(target.id)
  if (readError || !artist) return { kind: 'failed', error: readError ?? { message: 'Linked artist not readable' } }
  return { kind: 'linked', artist }
}

const snapshot = (candidates: IdentityCandidate[]) =>
  candidates.map(({ id, artist_name, disambiguation, tier, lineup_count }) => ({ id, name: artist_name, disambiguation, tier, lineup_count }))

/**
 * Start tracking an existing identity: set it tracked, and add the Discord follow placeholder the insert trigger would have
 * added unless the identity already has one (kept when tracking stopped). Retained elevation (DEC-137): members cannot
 * write is_active or read the follow table.
 */
export async function startTracking(catalog: SupabaseClient, artistId: string): Promise<{ artist: Record<string, unknown> | null; error: unknown }> {
  const { data: tracked, error } = await catalog.from('artists').update({ is_active: true }).eq('id', artistId).select().single()
  if (error || !tracked) return { artist: null, error }
  const { count } = await catalog.from('discord_artist_follows').select('id', { count: 'exact', head: true }).eq('artist_id', tracked.id)
  if (!count) {
    const { error: followError } = await catalog.from('discord_artist_follows').insert({ artist_id: tracked.id, notify_types: ['album', 'single'], is_paused: false })
    if (followError) console.error('Error adding the Discord follow placeholder:', followError)
  }
  return { artist: tracked as Record<string, unknown>, error: null }
}

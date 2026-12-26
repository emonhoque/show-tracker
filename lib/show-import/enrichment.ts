import { hasShowStarted } from '@/lib/attendance'
import { showDay } from '@/lib/show-calendar'
import { isTrustedBlobUrl } from '@/lib/blob-store'
import { BILLING_POSITION } from '@/lib/show-import/contract'
import { isTicketProviderKey, suggestTicketProvider } from '@/lib/ticket-providers'
import { validateUrl } from '@/lib/validation'
import {
  canonicalEntity, effectiveArtist, nameKey,
  type BatchUpdate, type ExistingShow, type LineupDraft, type ReviewContext, type ShowDraft,
} from './review'

export interface EnrichmentChoice {
  targetId: string
  approved: string[]
  flagsChecked: boolean
}

type Scalar = 'ticket_url' | 'ticket_provider' | 'poster'
export type EnrichmentProposal =
  | { key: string; kind: Scalar; value: string; previous: string | null; review: boolean }
  | { key: string; kind: 'artist'; entry: LineupDraft; name: string; artist: string | null; distinct: boolean; review: boolean }
export type EnrichmentArtistNote = { name: string; message: string }

/** Only the importer-owned full SHA-256 paths can prove a re-import is the same poster without fetching it. */
export function matchesImportedPoster(url: string | null, hash: string): boolean {
  return isTrustedBlobUrl(url) && Boolean(url?.match(/^https:\/\/[^/]+\/posters\/import-[0-9a-f-]{36}-([0-9a-f]{64})\.(?:jpg|png|webp)$/)?.[1] === hash)
}

export function describeEnrichment(ctx: ReviewContext, show: ShowDraft, target: ExistingShow) {
  const proposals: EnrichmentProposal[] = []
  const artistNotes: EnrichmentArtistNote[] = []
  const saved = target.enrichment
  if (!saved) return { proposals, artistNotes, past: false }

  const url = validateUrl(show.ticket_url.trim())
  const link = url.isValid ? url.sanitizedValue : null
  const provider = isTicketProviderKey(show.ticket_provider) ? show.ticket_provider : null
  const combined = suggestTicketProvider(link || saved.ticket_url)?.key
  const mismatchedPair = Boolean(combined && (provider || saved.ticket_provider) && combined !== (provider || saved.ticket_provider))
  if (link && link !== saved.ticket_url) {
    proposals.push({ key: 'ticket_url', kind: 'ticket_url', value: link, previous: saved.ticket_url, review: Boolean(saved.ticket_url) || mismatchedPair })
  }
  if (provider && provider !== saved.ticket_provider) {
    proposals.push({ key: 'ticket_provider', kind: 'ticket_provider', value: provider, previous: saved.ticket_provider, review: Boolean(saved.ticket_provider) || mismatchedPair })
  }
  if (show.poster && ctx.posters.get(show.poster)?.problem === null) {
    proposals.push({ key: `poster:${show.poster}`, kind: 'poster', value: show.poster, previous: target.poster_url, review: Boolean(target.poster_url) })
  }

  const past = hasShowStarted(saved.date_time, ctx.now)
  if (past) return { proposals, artistNotes, past }
  const seen = new Set<string>()
  for (const entry of show.lineup) {
    const { id, name, resolved } = effectiveArtist(ctx, entry)
    const entity = canonicalEntity(ctx.entities, 'artist', entry.artist)
    const mode = entity?.resolution?.mode
    // A created artist (with or without a Spotify profile chosen in review) is new to the show and to Show Tracker.
    const created = mode === 'new' || mode === 'spotify'
    const linked = entity && (mode === 'existing' || created) ? entity.ref : null
    const key = id ?? (created ? `new:${linked}` : nameKey(name))
    const existing = target.artists.find((a) => id && a.artist_id === id)
    const sameNames = target.artists.filter((a) => nameKey(a.name) === nameKey(name))
    let message = ''
    if (!resolved || !name || name.trim().length > 200) message = 'Resolve this artist in Venues, artists and groups first.'
    else if (existing) message = existing.billing && existing.billing !== BILLING_POSITION[entry.billing]
      ? `Already billed as ${existing.billing}. Existing billing is kept.` : 'Already on this lineup.'
    else if (sameNames.some((a) => !a.artist_id || !id) || seen.has(key)) message = 'A billed name or identity already matches. Review the identity before adding it.'
    if (message) {
      artistNotes.push({ name, message })
      continue
    }
    seen.add(key)
    const distinct = sameNames.length > 0
    proposals.push({
      key: `artist:${entry.artist}:${key}:${entry.billing}:${name}`, kind: 'artist', name, entry, artist: linked,
      distinct, review: distinct || entry.billing === 'headliner' || created,
    })
  }
  return { proposals, artistNotes, past }
}

export function approvedEnrichment(ctx: ReviewContext, show: ShowDraft, choice: EnrichmentChoice) {
  const target = ctx.resolved.shows.find((item) => item.id === choice.targetId && item.date === show.date && item.enrichment)
  if (!target || (show.review_flags.length && !choice.flagsChecked)) return null
  const { proposals } = describeEnrichment(ctx, show, target)
  return { target, proposals: proposals.filter(({ key }) => choice.approved.includes(key)) }
}

export function buildUpdate(show: ShowDraft, target: ExistingShow, proposals: EnrichmentProposal[], hashes: ReadonlyMap<string, string>): BatchUpdate | null {
  const { date_time, series_id, ticket_url, ticket_provider, lineup_revision } = target.enrichment!
  const { id, title, time_local, venue, city, venue_id, poster_url } = target
  const update: BatchUpdate = {
    import_id: show.import_id, id, date: showDay(date_time), match: { title, time_local, venue, city, venue_id, date_time, series_id },
    revision: lineup_revision, expected: {}, patch: {}, poster: null, lineup: [],
  }
  for (const proposal of proposals) {
    if (proposal.kind === 'artist') {
      update.lineup.push({ artist: proposal.artist, name: proposal.name, position: BILLING_POSITION[proposal.entry.billing], distinct: proposal.distinct })
    } else if (proposal.kind === 'poster') {
      const hash = hashes.get(proposal.value)
      if (hash && !matchesImportedPoster(poster_url, hash)) {
        update.expected.poster_url = poster_url
        update.poster = hash
      }
    } else {
      update.expected.ticket_url = ticket_url
      update.expected.ticket_provider = ticket_provider
      update.patch[proposal.kind] = proposal.value
    }
  }
  return update.lineup.length || update.poster || Object.keys(update.patch).length ? update : null
}

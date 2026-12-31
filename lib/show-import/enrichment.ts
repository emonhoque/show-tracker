import { hasShowStarted, tookPlace } from '@/lib/attendance'
import { isTrustedBlobUrl } from '@/lib/blob-store'
import { isSetOf } from '@/lib/companion/timetable-import'
import { appDay } from '@/lib/show-calendar'
import { BILLING_POSITION } from '@/lib/show-import/contract'
import { localInstant, localText, withinShow } from '@/lib/show-import/times'
import { isTicketProviderKey, suggestTicketProvider } from '@/lib/ticket-providers'
import { validateUrl } from '@/lib/validation'
import {
  batchEntry, batchPresales, batchTimetable, canonicalEntity, effectiveArtist, nameKey, presaleProblem,
  type BatchUpdate, type ExistingShow, type LineupDraft, type PresaleChoice, type ReviewContext, type ScheduleDraft, type ShowDraft,
} from './review'

// What a package adds to a show that exists. Something that is empty now is proposed as approved; anything that replaces or could be a mistake
// waits for a tick. A show that has started keeps its lineup and timetable (DEC-951).

export interface EnrichmentChoice {
  targetId: string
  approved: string[]
  flagsChecked: boolean
}

type Scalar = 'ticket_url' | 'ticket_provider' | 'google_photos_url' | 'poster'
interface SetClocks { starts: string; ends: string; stage: string }
export type EnrichmentProposal =
  | { key: string; kind: Scalar; value: string; previous: string | null; review: boolean }
  | { key: string; kind: 'artist'; entry: LineupDraft; name: string; artist: string | null; distinct: boolean; review: boolean }
  | { key: string; kind: 'set'; name: string; entryId: string; itemId: string | null; was: { starts_at: string; ends_at: string | null } | null; set: SetClocks; previous: SetClocks | null; review: boolean }
  | { key: string; kind: 'schedule'; entry: ScheduleDraft; review: boolean }
export type EnrichmentArtistNote = { name: string; message: string }

/** Only the importer's own paths, which carry the file's SHA-256 or its first half, can prove a re-import is the same poster without fetching it. */
export function matchesImportedPoster(url: string | null, hash: string): boolean {
  const stored = isTrustedBlobUrl(url) ? url!.match(/^https:\/\/[^/]+\/posters\/import-[0-9a-f-]{36}-([0-9a-f]{64}|[0-9a-f]{16})\.(?:jpg|png|webp)$/)?.[1] : undefined
  return Boolean(stored && hash.startsWith(stored))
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

  const past = tookPlace(saved, ctx.now)
  if (past) {
    const photos = validateUrl(show.photos_url.trim())
    if (photos.isValid && photos.sanitizedValue && saved.google_photos_url !== undefined && photos.sanitizedValue !== saved.google_photos_url) {
      proposals.push({ key: 'google_photos_url', kind: 'google_photos_url', value: photos.sanitizedValue, previous: saved.google_photos_url, review: Boolean(saved.google_photos_url) })
    }
  }
  // Also when it was cancelled or postponed: the database refuses the whole import for a lineup or timetable whose date has passed.
  if (hasShowStarted(saved.date_time, ctx.now)) return { proposals, artistNotes, past }

  const start = new Date(saved.date_time)
  const zone = saved.zone ?? null
  const timetable = saved.schedule ?? []
  const fits = (starts: string) => { const at = localInstant(starts, zone); return !Number.isNaN(at.getTime()) && withinShow(at, start) }
  const at = (local: string) => localInstant(local, zone).getTime()
  const seen = new Set<string>()
  /** The timetable has the artist's set by name only, for example from an imported timetable: with a second one the act would play twice. */
  const heldByName = (name: string) => timetable.some((row) => row.kind === 'set' && !row.entry_id && isSetOf(row.label, name))
  const BY_NAME = 'The timetable has this set by its name already, so its time is not added again.'
  for (const entry of show.lineup) {
    const { id, name, resolved } = effectiveArtist(ctx, entry)
    const entity = canonicalEntity(ctx.entities, 'artist', entry.artist)
    const mode = entity?.resolution?.mode
    // A created artist (with or without a Spotify profile chosen in review) is new to the show and to Show Tracker.
    const created = mode === 'new' || mode === 'spotify'
    const linked = entity && (mode === 'existing' || created) ? entity.ref : null
    const key = id ?? (created ? `new:${linked}` : nameKey(name))
    const own = target.artists.filter((a) => id && a.artist_id === id)
    const existing = own[0]
    const sameNames = target.artists.filter((a) => nameKey(a.name) === nameKey(name))
    let message = ''
    if (!resolved || !name || name.trim().length > 200) message = 'Resolve this artist in Matches first.'
    else if (existing) message = existing.billing && existing.billing !== BILLING_POSITION[entry.billing]
      ? `Already billed as ${existing.billing}. Existing billing is kept.` : 'Already on this lineup.'
    else if (sameNames.some((a) => !a.artist_id || !id) || seen.has(key)) message = 'A billed name or identity already matches. Review the identity before adding it.'

    // A set time needs one certain entry: an artist listed twice, here or there, is left to the timetable editor.
    const place = existing ?? (sameNames.length === 1 && !sameNames[0].artist_id ? sameNames[0] : undefined)
    const once = show.lineup.filter((other) => canonicalEntity(ctx.entities, 'artist', other.artist)?.ref === entity?.ref).length === 1
    if (resolved && message && place?.entry_id && once && own.length < 2 && entry.starts && fits(entry.starts)) {
      // A back-to-back set has one time, which stands on whichever of its artists has it.
      const shared = [place, ...target.artists.filter((other) => other !== place && place.b2b && other.b2b === place.b2b)]
      const holder = shared.find((other) => other.entry_id && timetable.some((row) => row.entry_id === other.entry_id))?.entry_id ?? place.entry_id
      const item = timetable.find((row) => row.entry_id === holder)
      const same = item && Date.parse(item.starts_at) === at(entry.starts) && (!entry.ends || (item.ends_at && Date.parse(item.ends_at) === at(entry.ends))) && (!entry.stage || nameKey(entry.stage) === nameKey(item.stage ?? ''))
      if (!item && heldByName(name)) message = BY_NAME
      else if (!same) {
        proposals.push({
          key: `set:${holder}:${entry.starts}:${entry.ends}:${entry.stage}`, kind: 'set', name, entryId: holder, itemId: item?.id ?? null,
          was: item ? { starts_at: item.starts_at, ends_at: item.ends_at } : null,
          // What the package leaves out stays as it is.
          set: { starts: entry.starts, ends: entry.ends || (item?.ends_at && Date.parse(item.ends_at) > at(entry.starts) ? localText(item.ends_at, zone) : ''), stage: entry.stage || (item?.stage ?? '') },
          previous: item ? { starts: localText(item.starts_at, zone), ends: item.ends_at ? localText(item.ends_at, zone) : '', stage: item.stage ?? '' } : null,
          review: timetable.length > 0,
        })
      }
    }
    if (message) {
      artistNotes.push({ name, message })
      continue
    }
    seen.add(key)
    const distinct = sameNames.length > 0
    const named = Boolean(entry.starts) && heldByName(name)
    if (named) artistNotes.push({ name, message: BY_NAME })
    proposals.push({
      key: `artist:${entry.artist}:${key}:${entry.billing}:${name}`, kind: 'artist', name, artist: linked,
      entry: entry.starts && (named || !fits(entry.starts)) ? { ...entry, starts: '', ends: '', stage: '' } : entry,
      distinct, review: distinct || entry.billing === 'headliner' || created,
    })
  }
  for (const [index, entry] of show.schedule.entries()) {
    if (!fits(entry.starts) || timetable.some((row) => row.kind === entry.kind && (entry.kind === 'doors' || (nameKey(row.label) === nameKey(entry.label) && Date.parse(row.starts_at) === at(entry.starts))))) continue
    if (entry.kind === 'doors' && show.schedule.findIndex((other) => other.kind === 'doors') !== index) continue
    proposals.push({ key: `schedule:${entry.kind}:${entry.label}:${entry.starts}`, kind: 'schedule', entry, review: timetable.length > 0 })
  }
  return { proposals, artistNotes, past }
}

/** The presales of the package this show does not have yet and that can still be added. */
export function openPresales(show: ShowDraft, target: ExistingShow | null, zone: string | null, now?: Date): PresaleChoice[] {
  if (target && (!target.enrichment || target.enrichment.lifecycle_status === 'cancelled' || hasShowStarted(target.enrichment.date_time, now))) return []
  const saved = target?.enrichment?.presales ?? []
  return show.presales.filter((presale) => !presaleProblem(presale, zone, now)
    && !saved.some((other) => nameKey(other.provider) === nameKey(presale.provider) && localText(other.starts_at, presale.time_zone ?? zone) === presale.starts))
}

export function buildUpdate(ctx: ReviewContext, show: ShowDraft, target: ExistingShow, proposals: EnrichmentProposal[], hashes: ReadonlyMap<string, string>): BatchUpdate | null {
  const saved = target.enrichment!
  const { date_time, series_id, ticket_url, ticket_provider, lineup_revision } = saved
  const { id, title, time_local, venue, city, venue_id, poster_url } = target
  const zone = saved.zone ?? null
  const update: BatchUpdate = {
    import_id: show.import_id, id, date: appDay(date_time), match: { title, time_local, venue, city, venue_id, date_time, series_id },
    zone, revision: lineup_revision, expected: {}, patch: {}, poster: null, lineup: [], sets: [], schedule: [],
    presales: batchPresales({ ...show, presales: openPresales(show, target, zone, ctx.now) }, zone, ctx.now),
  }
  for (const proposal of proposals) {
    if (proposal.kind === 'artist') {
      update.lineup.push({ ...batchEntry(ctx, proposal.entry), artist: proposal.artist, name: proposal.name, distinct: proposal.distinct })
    } else if (proposal.kind === 'set') {
      const { starts, ends, stage } = proposal.set
      update.sets.push({ entry_id: proposal.entryId, item_id: proposal.itemId, was: proposal.was, starts, ends: ends || null, stage: stage || null })
    } else if (proposal.kind === 'schedule') {
      update.schedule.push(batchTimetable(proposal.entry))
    } else if (proposal.kind === 'poster') {
      const hash = hashes.get(proposal.value)
      if (hash && !matchesImportedPoster(poster_url, hash)) {
        update.expected.poster_url = poster_url
        update.poster = hash
      }
    } else if (proposal.kind === 'google_photos_url') {
      update.expected.google_photos_url = saved.google_photos_url ?? null
      update.patch.google_photos_url = proposal.value
    } else {
      update.expected.ticket_url = ticket_url
      update.expected.ticket_provider = ticket_provider
      update.patch[proposal.kind] = proposal.value
    }
  }
  const additions = update.lineup.length + update.sets.length + update.schedule.length + update.presales.length
  return additions || update.poster || Object.keys(update.patch).length ? update : null
}

// A package show in the one show form (V2.2.5, DEC-941). The form knows nothing about packages: it gets a draft like Add Show does and hands one
// back. This file turns the review's show into that draft and what was changed into decisions of the review. Pure; nothing here saves.
import { emptyPresaleDraft } from '@/lib/presale-draft'
import { shiftDay } from '@/lib/show-calendar'
import type { NewVenue } from '@/components/show-editor/lookups'
import { sameDraft, toEditorArtist, type EditorArtist, type ShowDraft as EditorDraft, type VenueChoice } from '@/lib/show-editor/draft'
import { BILLING_POSITION, type Billing } from '@/lib/show-import/billing'
import type { ImportManifest } from '@/lib/show-import/contract'
import { newVenueRecord } from '@/lib/show-import/details'
import {
  canonicalEntity, earlySets, effectiveArtist, effectiveVenue, entityKey, lineupDraft, withSharedSets,
  type ExistingArtist, type ExistingVenue, type LineupDraft, type ReviewContext, type ShowDraft,
} from '@/lib/show-import/review'
import { decide, pickRecord, type ReviewState } from '@/lib/show-import/review-state'
import { onShowNight } from '@/lib/show-import/times'
import { bostonToUTC, showClockOf } from '@/lib/time'

/** An artist or venue of the package has no id yet. In the form it carries this one, which no request accepts. */
const PACKAGE = 'package:'
export const packageId = (ref: string) => `${PACKAGE}${ref}`
export const packageRef = (id: string | null | undefined) => (id?.startsWith(PACKAGE) ? id.slice(PACKAGE.length) : null)

export interface NotedArtist { ref: string; name: string; note: string; spotify: { id: string; name: string; image: string | null } | null }
/** What the form found or added while it was open. It counts only when the form is saved, and only as far as the show uses it. */
export interface EditNotes {
  artists: Map<string, NotedArtist>
  venues: Map<string, NewVenue>
  knownArtists: Map<string, ExistingArtist>
  knownVenues: Map<string, ExistingVenue>
}
export const emptyNotes = (): EditNotes => ({ artists: new Map(), venues: new Map(), knownArtists: new Map(), knownVenues: new Map() })

/** A name for an entry the administrator adds, different from every one there is. */
export function nextRef(taken: ReadonlyArray<{ ref: string }>, noted: ReadonlyMap<string, unknown>): string {
  let n = 1
  while (taken.some(({ ref }) => ref === `added-${n}`) || noted.has(`added-${n}`)) n++
  return `added-${n}`
}

export function newVenueChoice(ref: string, venue: { name: string; city: string; address?: string | null; region?: string | null; country?: string | null; time_zone?: string | null }): VenueChoice {
  return { kind: 'new', id: packageId(ref), name: venue.name, city: venue.city, address: venue.address || null, region: venue.region || null, country: venue.country || null, time_zone: venue.time_zone || null }
}

export function venueChoice(ctx: ReviewContext, ref: string): VenueChoice {
  const venue = effectiveVenue(ctx, ref)
  if (!venue.resolved) return { kind: 'text', id: null, name: venue.name, city: venue.city }
  if (venue.id) {
    const { record } = venue
    return { kind: 'linked', id: venue.id, name: venue.name, city: venue.city, address: record?.address ?? null, region: record?.region ?? null, country: record?.country ?? null, time_zone: venue.zone }
  }
  return newVenueChoice(canonicalEntity(ctx.entities, 'venue', ref)!.ref, venue.added ?? venue)
}

const rowKey = (index: number) => `package-${index}`

export function toEditorDraft(ctx: ReviewContext, show: ShowDraft): EditorDraft {
  const lineup = show.lineup.map((entry, index): EditorArtist => {
    const { id, name } = effectiveArtist(ctx, entry)
    const entity = canonicalEntity(ctx.entities, 'artist', entry.artist)
    const mode = entity?.resolution?.mode
    const record = id ? ctx.resolved.artists[entity!.ref]?.candidates.find((candidate) => candidate.id === id) : undefined
    const chosen = entity?.resolution?.mode === 'spotify' ? entity.resolution : null
    return {
      ...toEditorArtist({
        artist: name, position: BILLING_POSITION[entry.billing], artist_id: mode === 'unlinked' ? null : id ?? packageId(entity?.ref ?? entry.artist),
        ...(record && record.artist_name !== name ? { artist_name: record.artist_name } : {}),
        spotify_id: record?.spotify_id ?? chosen?.spotify_id ?? '', spotify_url: '', image_url: record?.image_url ?? chosen?.image_url ?? undefined,
        set_tag: entry.set_label || undefined, b2b_group: entry.b2b ?? undefined,
      }),
      key: rowKey(index), start: entry.starts.slice(11), end: entry.ends.slice(11),
    }
  })
  return {
    title: show.title, date: show.date, time: show.time, venue: venueChoice(ctx, show.venue), series_id: show.group ?? '', lineup,
    ticket_url: show.ticket_url, ticket_provider: show.ticket_provider, presale: emptyPresaleDraft(), poster_url: show.poster ?? '', notes: show.notes, google_photos_url: show.photos_url,
  }
}

/** The clock of a version 1 package time at this venue; such a package always writes Eastern time. */
const packageClock = (show: ShowDraft, zone: string | null | undefined) => {
  if (!show.package_clock) return null
  const start = bostonToUTC(show.package_clock.date, show.package_clock.time)
  return Number.isNaN(start.getTime()) ? null : showClockOf(start, zone ?? null)
}

/** After another venue was chosen, a package time nobody touched is written on the new venue's clock. A typed time stays as typed. */
export function followVenue(show: ShowDraft, before: EditorDraft, after: EditorDraft): EditorDraft {
  if (before.venue.time_zone === after.venue.time_zone || after.date !== before.date || after.time !== before.time) return after
  const was = packageClock(show, before.venue.time_zone)
  const now = packageClock(show, after.venue.time_zone)
  return was && now && was.date === before.date && was.time === before.time ? { ...after, date: now.date, time: now.time } : after
}

/** What is answered beside the form. */
export interface EditExtras {
  separate: string[]
  flags_checked: boolean
  /** The sets long before the show: `night` moves them to the night of the show, `written` keeps them. */
  early: 'night' | 'written' | null
}
export const extrasOf = (show: ShowDraft): EditExtras => ({ separate: show.separate, flags_checked: show.flags_checked, early: show.times_checked ? 'written' : null })

const dayNumber = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86_400_000

/** The review after the form was saved. `before` is the draft the form was opened with. */
export function applyEditorDraft(state: ReviewState, ctx: ReviewContext, show: ShowDraft, before: EditorDraft, after: EditorDraft, notes: EditNotes, extras: EditExtras): { state: ReviewState; show: ShowDraft } {
  let next = state
  const add = (kind: 'venue' | 'artist', entry: { ref: string; name: string; [field: string]: unknown }) => {
    const list = kind === 'venue' ? 'venues' : 'artists'
    if (!next.manifest[list].some(({ ref }) => ref === entry.ref)) next = { ...next, manifest: { ...next.manifest, [list]: [...next.manifest[list], entry] } as ImportManifest }
  }
  const linkedRef = (kind: 'venue' | 'artist', id: string) =>
    next.manifest[kind === 'venue' ? 'venues' : 'artists'].find(({ ref }) => { const { resolution } = next.entities.get(entityKey(kind, ref)) ?? {}; return resolution?.mode === 'existing' && resolution.id === id })?.ref

  // ---- Venue
  const chooseVenue = (): string => {
    const choice = after.venue
    if (choice.kind === 'text' || (choice.id === before.venue.id && choice.kind === before.venue.kind)) return show.venue
    const own = packageRef(choice.id)
    if (own) {
      const noted = notes.venues.get(own)
      if (noted) add('venue', { ref: own, ...packageVenue(noted) })
      if (!canonicalEntity(next.entities, 'venue', own)) next = decide(next, 'venue', own, { mode: 'new' })
      return own
    }
    const known = linkedRef('venue', choice.id!)
    if (known) return known
    const record = { ...(notes.knownVenues.get(choice.id!) ?? { id: choice.id!, name: choice.name, city: choice.city, address: choice.address ?? null, slug: null, region: choice.region, country: choice.country, time_zone: choice.time_zone }), reason: 'picked' as const }
    // An undecided venue of the package is decided with it, for every show that names it. A decided one stays: only this show gets another.
    const ref = canonicalEntity(next.entities, 'venue', show.venue) ? nextRef(next.manifest.venues, notes.venues) : show.venue
    if (ref !== show.venue) add('venue', { ref, name: choice.name, city: choice.city })
    next = pickRecord(next, 'venue', ref, record)
    return ref
  }
  const venue = chooseVenue()

  // ---- Lineup
  const nameOf = (ref: string) => next.manifest.artists.find((artist) => artist.ref === ref)?.name ?? ''
  const chooseArtist = (row: EditorArtist, entry: LineupDraft | undefined): string => {
    const was = before.lineup.find(({ key }) => key === row.key)
    if (entry && was && was.artist_id === row.artist_id) return entry.artist
    const own = packageRef(row.artist_id)
    if (own) {
      const noted = notes.artists.get(own)
      if (noted) {
        add('artist', { ref: own, name: noted.name, ...(noted.note ? { disambiguation: noted.note } : {}) })
        next = decide(next, 'artist', own, noted.spotify ? { mode: 'spotify', spotify_id: noted.spotify.id, name: noted.spotify.name, image_url: noted.spotify.image } : { mode: 'new', spotify: false })
      }
      return own
    }
    const known = row.artist_id ? linkedRef('artist', row.artist_id) : undefined
    if (known) return known
    const undecided = entry && !canonicalEntity(next.entities, 'artist', entry.artist)
    const ref = undecided ? entry.artist : nextRef(next.manifest.artists, notes.artists)
    if (!undecided) add('artist', { ref, name: row.artist.trim() })
    if (row.artist_id) {
      const record = notes.knownArtists.get(row.artist_id) ?? { id: row.artist_id, artist_name: row.artist, disambiguation: null, spotify_id: row.spotify_id || null, slug: null, image_url: row.image_url ?? null }
      next = pickRecord(next, 'artist', ref, { ...record, reason: 'picked' })
    } else next = decide(next, 'artist', ref, { mode: 'unlinked' })
    return ref
  }

  const zone = after.venue.kind === 'text' ? effectiveVenue(ctx, show.venue).zone : after.venue.time_zone ?? null
  const moved = dayNumber(after.date) - dayNumber(before.date)
  const night = (starts: string, ends: string) => onShowNight(after, { starts, ends }, zone) ?? { starts, ends }
  const wasEarly = new Set(extras.early === 'night' ? earlySets(ctx, show) : [])
  const lineup = withSharedSets(after.lineup.map((row): LineupDraft => {
    const index = before.lineup.findIndex(({ key }) => key === row.key)
    const entry = show.lineup[index] as LineupDraft | undefined
    const artist = chooseArtist(row, entry)
    const typed = row.start !== (before.lineup[index]?.start ?? '') || row.end !== (before.lineup[index]?.end ?? '')
    const day = (local: string) => (local && Number.isFinite(moved) && moved ? `${shiftDay(local.slice(0, 10), moved)}T${local.slice(11)}` : local)
    const times = !row.start ? { starts: '', ends: '' }
      : typed || !entry ? night(`${after.date}T${row.start}`, row.end ? `${after.date}T${row.end}` : '')
      : wasEarly.has(entry) ? night(day(entry.starts), day(entry.ends))
      : { starts: day(entry.starts), ends: day(entry.ends) }
    return lineupDraft(artist, row.position.toLowerCase() as Billing, {
      billed_name: row.artist.trim() === nameOf(artist) ? '' : row.artist.trim(), set_label: row.set_tag?.trim() ?? '', b2b: row.b2b_group ?? null, ...times, stage: times.starts ? entry?.stage ?? '' : '',
    })
  }))

  // The package's own time stays in charge until another one is typed.
  const clock = packageClock(show, zone)
  const kept = Boolean(clock && clock.date === after.date && clock.time === after.time)
  const day = (local: string) => (local && Number.isFinite(moved) && moved ? `${shiftDay(local.slice(0, 10), moved)}T${local.slice(11)}` : local)
  const changed: ShowDraft = {
    ...show, title: after.title, date: after.date, time: after.time, package_clock: kept ? show.package_clock : null, venue, group: after.series_id || null, lineup,
    schedule: moved ? show.schedule.map((entry) => ({ ...entry, starts: day(entry.starts), ends: day(entry.ends) })) : show.schedule,
    ticket_url: after.ticket_url, ticket_provider: after.ticket_provider, notes: after.notes, photos_url: after.google_photos_url, poster: after.poster_url || null,
    separate: extras.separate, flags_checked: extras.flags_checked, times_checked: extras.early === 'written', edited: show.edited || !sameDraft(before, after),
  }
  return { state: { ...next, shows: next.shows.map((item) => (item.import_id === show.import_id ? changed : item)) }, show: changed }
}

/** A venue typed in the form, in the words of a package. */
export const packageVenue = ({ name, city, region, country, time_zone, address }: NewVenue) => ({
  name, city, ...(address ? { address } : {}), ...(region ? { region } : {}), ...(country ? { country } : {}), ...(time_zone ? { time_zone } : {}),
})

/** The fields of a new venue of the package, for editing it before it is added. */
export function venueFields(manifest: ImportManifest, ref: string): NewVenue {
  const venue = newVenueRecord(manifest.venues.find((entry) => entry.ref === ref)!)
  return { name: venue.name, city: venue.city, region: venue.region ?? '', country: venue.country ?? '', time_zone: venue.time_zone ?? '', address: venue.address ?? '' }
}

/** New venues and artists of the package that a search in the form offers as well. */
export function packageMatches(ctx: Pick<ReviewContext, 'manifest' | 'entities'>, kind: 'venue' | 'artist', query: string): string[] {
  const text = query.trim().toLowerCase()
  if (!text) return []
  return ctx.manifest[kind === 'venue' ? 'venues' : 'artists'].flatMap(({ ref, name }) => {
    const mode = ctx.entities.get(entityKey(kind, ref))?.resolution?.mode
    return name.toLowerCase().includes(text) && (mode === 'new' || mode === 'spotify') ? [ref] : []
  }).slice(0, 5)
}

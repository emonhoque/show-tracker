// The content of the one show form (V2.2.5, DEC-941): Add Show, Edit Show and the import review fill the same draft, check it with the same
// rules and get the same words back. Nothing here saves, reads the network or draws.
import { needsSameActAnswer } from '@/lib/entities'
import { presaleDraftEntered, presaleDraftError, type PresaleDraft } from '@/lib/presale-draft'
import { clocksOf, type SetTimeInput, type StoredSet } from '@/lib/show-editor/set-times'
import type { ShowArtist } from '@/lib/types'
import { validateCity, validateDate, validateNotes, validateTime, validateTitle, validateUrl, validateVenue } from '@/lib/validation'

/** Where a show takes place. */
export interface VenueChoice {
  /**
   * `linked` is a venue of Show Tracker. `new` is one the import will add when it is approved. `text` is only typed: it is not a choice yet,
   * except for an older show whose venue was never linked.
   */
  kind: 'linked' | 'new' | 'text'
  id: string | null
  name: string
  city: string
  address?: string | null
  region?: string | null
  country?: string | null
  /** Undefined until it is known; null when the venue has none (then its shows are in Eastern time). */
  time_zone?: string | null
}

/** One artist of the lineup while it is edited. */
export interface EditorArtist extends ShowArtist {
  /** Stays with the row when it is moved, so what is open and typed stays with it. */
  key: string
  start: string
  end: string
  stored: StoredSet | null
  /** The set times are written here when only the timetable editor can change them. */
  timetable?: string
}

export interface ShowDraft {
  title: string
  date: string
  time: string
  venue: VenueChoice
  series_id: string
  lineup: EditorArtist[]
  ticket_url: string
  ticket_provider: string
  presale: PresaleDraft
  poster_url: string
  notes: string
  google_photos_url: string
}

export const NO_VENUE: VenueChoice = { kind: 'text', id: null, name: '', city: '' }

let made = 0
/** Row keys never leave the page; they only have to differ. */
const nextKey = () => `artist-${(made += 1)}`

export function toEditorArtist(entry: ShowArtist): EditorArtist {
  return { ...entry, key: entry.entry_id ?? nextKey(), start: '', end: '', stored: null }
}

/** Another set by the same artist, right after the first. */
export function secondSet(lineup: readonly EditorArtist[], key: string): EditorArtist[] {
  const at = lineup.findIndex((entry) => entry.key === key)
  if (at < 0) return [...lineup]
  const { artist, position, artist_id, artist_slug, spotify_id, spotify_url, image_url } = lineup[at]
  const copy = toEditorArtist({ artist, position, artist_id, artist_slug, spotify_id, spotify_url, ...(image_url ? { image_url } : {}) })
  return [...lineup.slice(0, at + 1), copy, ...lineup.slice(at + 1)]
}

export interface TimetableEntry { id: string; kind: string; entry_id: string | null; starts_at: string; ends_at: string | null }

/** Puts the timetable's sets beside their artists. An artist with several sets under one entry keeps them in the timetable editor. */
export function withStoredSets(lineup: readonly EditorArtist[], items: readonly TimetableEntry[], showStart: string, zone: string | null | undefined,
  write: (instant: string) => string): EditorArtist[] {
  return lineup.map((entry) => {
    const own = items.filter((item) => item.kind === 'set' && item.entry_id !== null && item.entry_id === entry.entry_id)
    if (own.length === 0) return entry
    const stored = { item_id: own[0].id, starts_at: own[0].starts_at, ends_at: own[0].ends_at }
    const clocks = own.length === 1 ? clocksOf(stored, showStart, zone) : null
    if (clocks) return { ...entry, ...clocks, stored }
    return { ...entry, timetable: own.map((item) => `${write(item.starts_at)}${item.ends_at ? ` to ${write(item.ends_at)}` : ''}`).join(', ') }
  })
}

/** The lineup as it is saved: without what only the form needs. */
export function toShowArtists(lineup: readonly EditorArtist[]): ShowArtist[] {
  return lineup.map((artist) => {
    const entry: ShowArtist & Partial<EditorArtist> = { ...artist }
    for (const own of ['key', 'start', 'end', 'stored', 'timetable', 'artist_name'] as const) delete entry[own]
    return entry
  })
}

/** The set times that have to be saved. `moved`: the show got another date, time or zone, so every set in the form moves with it. */
export function changedSets(lineup: readonly EditorArtist[], before: readonly EditorArtist[], moved: boolean): SetTimeInput[] {
  const saved = new Map(before.map((entry) => [entry.key, entry]))
  return lineup.flatMap((entry, slot) => {
    if (entry.timetable) return []
    const old = saved.get(entry.key)
    const typed = entry.start !== (old?.start ?? '') || entry.end !== (old?.end ?? '')
    // The set of a replaced act is written again, so that it belongs to the new one.
    const replaced = entry.stored !== null && entry.same_act === false
    if (!typed && !replaced && !(moved && entry.stored)) return []
    return [{
      slot, entry_id: entry.entry_id ?? null, item_id: entry.stored?.item_id ?? null,
      was: entry.stored && { starts_at: entry.stored.starts_at, ends_at: entry.stored.ends_at }, start: entry.start, end: entry.end,
    }]
  })
}

/** Where a problem is shown, in the order of the form. `lineup:<key>` is one artist. */
export type ProblemField = 'title' | 'date' | 'time' | 'venue' | 'city' | `lineup:${string}` | 'ticket_url' | 'presale' | 'notes' | 'google_photos_url'
export interface Problem { field: ProblemField; message: string }

export interface CheckOptions {
  /** The unlinked venue text a show was opened with: it may stay. */
  openedVenue?: { name: string; city: string } | null
  /** The lineup as saved, to ask whether a changed entry is still the same act. */
  savedLineup?: readonly ShowArtist[]
  tickets: boolean
  presale: boolean
  photos: boolean
}

const checked = (field: ProblemField, result: { isValid: boolean; error?: string }): Problem[] => (result.isValid ? [] : [{ field, message: result.error ?? 'Check this field.' }])

function venueProblems({ kind, name, city }: VenueChoice, opened: CheckOptions['openedVenue']): Problem[] {
  if (!name.trim()) return [{ field: 'venue', message: 'Choose a venue.' }]
  const kept = kind === 'text' && opened?.name === name && opened.city === city
  if (kind === 'text' && !kept) return [{ field: 'venue', message: 'Choose this venue from the list, or add it.' }]
  // The server copies the text of a linked venue itself; only typed text has to pass here.
  if (kind === 'linked') return []
  return [...checked('venue', validateVenue(name)), ...checked('venue', validateCity(city))].slice(0, 1)
}

/** Everything that keeps the show from being saved, in the order of the form. */
export function showProblems(draft: ShowDraft, options: CheckOptions): Problem[] {
  const saved = new Map((options.savedLineup ?? []).flatMap((entry) => (entry.entry_id ? [[entry.entry_id, entry] as const] : [])))
  return [
    ...checked('title', validateTitle(draft.title)),
    ...checked('date', validateDate(draft.date)),
    ...checked('time', validateTime(draft.time)),
    ...venueProblems(draft.venue, options.openedVenue),
    ...draft.lineup.flatMap((entry): Problem[] => {
      const field = `lineup:${entry.key}` as const
      if (!entry.artist.trim()) return [{ field, message: 'Enter the name of this artist, or remove the entry.' }]
      if (entry.end && !entry.start) return [{ field, message: 'Enter when this set starts.' }]
      if (entry.same_act === undefined && needsSameActAnswer(entry.entry_id ? saved.get(entry.entry_id) : undefined, entry)) {
        return [{ field, message: 'Say whether this is the same act or a different one.' }]
      }
      return []
    }),
    ...(options.tickets ? checked('ticket_url', validateUrl(draft.ticket_url)) : []),
    ...(options.presale && presaleDraftEntered(draft.presale) && presaleDraftError(draft.presale) ? [{ field: 'presale' as const, message: presaleDraftError(draft.presale) }] : []),
    ...checked('notes', validateNotes(draft.notes)),
    ...(options.photos ? checked('google_photos_url', validateUrl(draft.google_photos_url)) : []),
  ]
}

/** Whether anything a person typed or chose differs. What the form reads itself (a venue's address, a picture) does not count. */
export function sameDraft(a: ShowDraft, b: ShowDraft): boolean {
  const own = ({ venue, lineup, presale, ...rest }: ShowDraft) => JSON.stringify([
    rest, [venue.kind, venue.id, venue.name, venue.city], presaleDraftEntered(presale) ? presale : null,
    lineup.map((entry) => [entry.key, entry.artist, entry.position, entry.artist_id ?? null, entry.set_tag ?? null, entry.b2b_group ?? null, entry.same_act ?? null, entry.start, entry.end]),
  ])
  return own(a) === own(b)
}

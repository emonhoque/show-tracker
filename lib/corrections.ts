// Corrections (V2.3.6, FT-0408): what a member can suggest about a record, what each topic asks for, and how its values read. Shared by the
// dialog, the member's own list, the administrators' list and the routes. The rules themselves are in the database (MIG-159); this reads a pasted link
// into the form they want and says why another one is refused.
import { parseAppleMusicProfileUrl } from '@/lib/apple-music'
import { parseAppleMusicReleaseUrl } from '@/lib/apple-music-release'
import { parseSpotifyArtistInput } from '@/lib/artist-link-input'
import type { Permission } from '@/lib/permissions'
import { parseSoundCloudProfileUrl } from '@/lib/soundcloud'
import { countryName } from '@/lib/venue-region'

export const CORRECTION_KINDS = ['show', 'artist', 'venue', 'group', 'release'] as const
export type CorrectionKind = (typeof CORRECTION_KINDS)[number]
export type CorrectionState = 'open' | 'done' | 'declined' | 'withdrawn'
/** What a state is called, for members and administrators alike. */
export const STATE_LABELS: Record<CorrectionState, string> = { open: 'Pending', done: 'Resolved', declined: 'Declined', withdrawn: 'Withdrawn' }

export const KIND_LABELS: Record<CorrectionKind, { one: string; many: string }> = {
  show: { one: 'Show', many: 'Shows' }, artist: { one: 'Artist', many: 'Artists' }, venue: { one: 'Venue', many: 'Venues' },
  group: { one: 'Group', many: 'Groups' }, release: { one: 'Release', many: 'Releases' },
}

/** Who answers for each kind of record, besides full administrators. The same rule is private.correction_permission in the database. */
export const KIND_PERMISSIONS: Record<CorrectionKind, Permission> = {
  show: 'shows.manage', artist: 'artists.manage', venue: 'venues.manage', group: 'groups.manage', release: 'releases.manage',
}

/** What the member fills in: `words` is only the note, `own` is something they can change themselves. */
export type CorrectionInput = 'own' | 'words' | 'link' | 'record' | 'region' | 'zone' | 'name' | 'color' | 'guide'
interface Topic { label: string; ask: string; input: CorrectionInput; placeholder?: string }

export const TOPICS = {
  show: {
    details: { label: 'Title, date, venue or ticket link', ask: 'What should it say?', input: 'own' },
    lineup: { label: 'Lineup', ask: 'What should it say?', input: 'own' },
    set_times: { label: 'Set times', ask: 'What should it say?', input: 'own' },
    concert_day: { label: 'Concert Day details', ask: 'What should it say?', input: 'words' },
    presale: { label: 'Presale', ask: 'What should it say?', input: 'words' },
    duplicate: { label: 'Duplicate show', ask: 'Which show is it a duplicate of?', input: 'record' },
    delete: { label: 'Request removal', ask: 'Reason', input: 'words' },
  },
  artist: {
    apple_music: { label: 'Apple Music link', ask: 'Apple Music artist link', input: 'link', placeholder: 'https://music.apple.com/us/artist/…' },
    soundcloud: { label: 'SoundCloud link', ask: 'SoundCloud profile link', input: 'link', placeholder: 'https://soundcloud.com/…' },
    spotify: { label: 'Spotify link', ask: 'Spotify artist link', input: 'link', placeholder: 'https://open.spotify.com/artist/…' },
    duplicate: { label: 'Duplicate artist', ask: 'Which artist is it a duplicate of?', input: 'record' },
  },
  venue: {
    region: { label: 'Region or country', ask: 'Region and country', input: 'region' },
    time_zone: { label: 'Time zone', ask: 'Time zone', input: 'zone', placeholder: 'America/Chicago' },
    arrival: { label: 'Getting there', ask: 'Section', input: 'guide' },
    alias: { label: 'Missing alternate name', ask: 'Alternate name', input: 'name' },
    duplicate: { label: 'Duplicate venue', ask: 'Which venue is it a duplicate of?', input: 'record' },
  },
  group: {
    information: { label: 'Festival information', ask: 'What should it say?', input: 'words' },
    color: { label: 'Festival color', ask: 'Color', input: 'color' },
    duplicate: { label: 'Duplicate group', ask: 'Which group is it a duplicate of?', input: 'record' },
  },
  release: {
    apple_music: { label: 'Apple Music link', ask: 'Apple Music link', input: 'link', placeholder: 'https://music.apple.com/us/album/…' },
  },
} as const satisfies Record<CorrectionKind, Record<string, Topic>>

export const topicOf = (kind: string, topic: string): Topic | null =>
  (TOPICS as Record<string, Record<string, Topic>>)[kind]?.[topic] ?? null
export const topicLabel = (kind: string, topic: string): string => topicOf(kind, topic)?.label ?? 'Other'

export const GUIDE_TOPICS = [
  { field: 'transit_note', label: 'Public transit' }, { field: 'parking_note', label: 'Parking' }, { field: 'entry_note', label: 'Entry' },
  { field: 'access_note', label: 'Accessibility' }, { field: 'website_url', label: 'Website' }, { field: 'directions_url', label: 'Directions page' },
] as const
export type GuideTopic = (typeof GUIDE_TOPICS)[number]['field']

/** A proposal, and a value of today, in the one shape the database keeps for its topic. */
export interface CorrectionValue { value?: string | null; values?: string[] | null; field?: string; country?: string | null; region?: string | null; id?: string }

/** The value in words; null when there is none. A duplicate reads as the other record, which its reader names. */
export function valueText(value: CorrectionValue | null | undefined): string | null {
  if (!value) return null
  if (value.values) return value.values.join(', ') || null
  if ('country' in value) return [value.region, countryName(value.country) ?? value.country].filter(Boolean).join(', ') || null
  return value.value || null
}

/** A pasted link in the form the record keeps, or the sentence that says what is wrong with it. */
export function readCorrectionLink(kind: string, topic: string, input: string): { value: string } | { error: string } {
  if (kind === 'artist' && topic === 'soundcloud') { const read = parseSoundCloudProfileUrl(input); return read.ok ? { value: read.url } : { error: read.error } }
  if (kind === 'artist' && topic === 'spotify') { const read = parseSpotifyArtistInput(input); return read.ok ? { value: `https://open.spotify.com/artist/${read.id}` } : { error: read.error } }
  // Without the name in the address, so that the same profile pasted by two members is the same proposal.
  if (kind === 'artist' && topic === 'apple_music') {
    const read = parseAppleMusicProfileUrl(input)
    return read.ok ? { value: `https://music.apple.com/${read.storefront}/artist/${read.id}` } : { error: read.error }
  }
  if (kind === 'release' && topic === 'apple_music') {
    const read = parseAppleMusicReleaseUrl(input)
    if (!read.ok) return { error: read.error }
    const page = new URL(input.trim()).pathname.split('/').filter(Boolean)
    const last = page[page.length - 1]
    return { value: `https://music.apple.com/${read.storefront}/${page[1].toLowerCase()}/${last}${last === read.id ? '' : `?i=${read.id}`}` }
  }
  return { error: 'Add a note instead.' }
}

/** A record as a request names it. */
export interface CorrectionRecord { id: string; label: string; detail: string | null; slug: string | null; image_url: string | null }

/** The page of a record; a release has none, so its artist's page. */
export function recordHref(kind: CorrectionKind, record: Pick<CorrectionRecord, 'slug'> | null): string | null {
  if (!record?.slug) return null
  const root = { show: '/shows', artist: '/artists', venue: '/venues', group: '/series', release: '/artists' }[kind]
  return `${root}/${encodeURIComponent(record.slug)}`
}

export interface CorrectionForm {
  record: CorrectionRecord
  topics: { topic: string; current: (CorrectionValue & Record<string, unknown>) | null; mine: boolean }[]
}
export interface OwnCorrection {
  id: string; kind: CorrectionKind; topic: string; state: CorrectionState; record_label: string; record: CorrectionRecord | null
  proposed: CorrectionValue | null; other: CorrectionRecord | null; note: string | null; source_url: string | null
  created_at: string; answered_at: string | null; reason: string | null
}
export interface AdminCorrection {
  id: string; kind: CorrectionKind; topic: string; state: CorrectionState; record_label: string; record: CorrectionRecord | null
  /** The record was deleted; it is in the recycling bin. */
  gone: boolean; recycled: boolean
  proposed: CorrectionValue | null; other: CorrectionRecord | null; seen: CorrectionValue | null; current: CorrectionValue | null
  /** The record already is as the request asks. */
  met: boolean
  created_at: string; answered_at: string | null; answered_by: string | null; reason: string | null
  requests: { id: string; name: string; username: string | null; avatar_url: string | null; created_at: string; note: string | null; source_url: string | null }[]
}

/** Whether today's value is no longer the one the member saw. */
export const changedSince = (correction: Pick<AdminCorrection, 'seen' | 'current'>): boolean =>
  correction.seen !== null && correction.current !== null && valueText(correction.seen) !== valueText(correction.current)

/** What an administrator can do with a request: a record that is gone can only be closed, or confirmed when going was the point. */
export function answersFor(correction: Pick<AdminCorrection, 'gone' | 'recycled' | 'met' | 'topic'>): { edit: boolean; right: boolean; decline: boolean } {
  return { edit: !correction.gone && !correction.recycled && !correction.met, right: correction.met, decline: true }
}

/** Where the editor of a request is. The page reads `correction` and opens the right window with the proposed value (components/corrections/useCorrectionWork). */
export function editorHref(correction: Pick<AdminCorrection, 'id' | 'kind' | 'topic' | 'record'>): string | null {
  const { kind, topic, id, record } = correction
  const query = `correction=${id}`
  if (kind === 'artist') return `/profile/settings/admin/artists?${query}`
  if (kind === 'venue') return `/profile/settings/admin/venues?${query}`
  if (kind === 'release') return `/profile/settings/admin/releases?tab=apple-music&${query}`
  if (kind === 'group' && topic === 'duplicate') return `/profile/settings/admin/groups?q=${encodeURIComponent(record?.label ?? '')}&${query}`
  const href = recordHref(kind, record)
  return href && `${href}?${query}`
}

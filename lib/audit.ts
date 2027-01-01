// Administrative audit log (MAINT-11, MIG-039; secret badges and badge backfills since MAINT-12, MIG-040). The database records and reduces the values; this turns a stored event
// into the sentences and comparisons the admin page shows. Pure and client-safe, shared with the read route.

import { z } from 'zod'
import { fromZonedTime } from 'date-fns-tz'
import { ADMIN_TIME_ZONE, formatAdminTimestamp } from '@/lib/admin-time'
import { isTrustedBlobUrl } from '@/lib/blob-store'
import { topicLabel } from '@/lib/corrections'
import { permissionLabel } from '@/lib/permissions'
import { stampDesign } from '@/lib/passport-stamps'
import { SERIES_TYPE_LABELS } from '@/lib/series'
import type { LifecycleStatus } from '@/lib/show-lifecycle'
import { STATUS_LABELS } from '@/lib/show-lifecycle-text'
import { getTicketProvider } from '@/lib/ticket-providers'
import { clock12 } from '@/lib/time'

export const AUDIT_RECORDS = [
  ['show', 'Shows'], ['group', 'Groups'], ['artist', 'Artists'], ['venue', 'Venues'], ['secret_badge', 'Secret badges'],
  ['badge_backfill', 'Badge backfills'], ['show_import', 'AI imports'],
  // V2.2.5: directory files. Counts only; the changed records are listed as their own changes in the same event.
  ['data_import', 'File imports'], ['data_export', 'Exports'],
  // MAINT-21 (MIG-051): administrators' release link changes and the automatic matching switch.
  ['release', 'Releases'], ['release_matching', 'Apple Music matching'],
  // B-122 (MIG-061): a new signup link issued on an invitation. The address is masked and the link is never recorded.
  ['invitation', 'Invitations'],
  // MIG-063: historical records associated with or released from a member. The account is recorded only as a hash.
  ['member_history', 'Historical records'],
  // MIG-064: an operator's consolidation of two accounts of one person. Neither account is named.
  ['account_consolidation', 'Account consolidations'],
  // FT-0317: the one Discord server and where each kind of announcement goes. Ids, a boundary date and a time zone only.
  ['discord_configuration', 'Discord configuration'],
  // MIG-101, MIG-158, MIG-190: the alerts to the administrator, who has a feature, its required checks, and the single members it is given to.
  ['feature_setting', 'Features and alerts'], ['feature_access', 'Features of single members'],
  // MIG-156: what a member may administer, and who became or stopped being a full administrator.
  ['member_permissions', 'Permissions'], ['administrator', 'Full administrators'],
  // MIG-159: an answered request of a member, by what it was about. Never the member's words.
  ['correction', 'Corrections'],
  // MIG-173 to MIG-175: suspensions, deletions, password resets and sign-in methods; and answered appeals, never their text.
  ['account', 'Accounts'], ['account_appeal', 'Account appeals'],
] as const
export const AUDIT_ACTIONS = [['created', 'Created'], ['updated', 'Changed'], ['deleted', 'Deleted'], ['import', 'Imports']] as const

export type AuditEntityType = 'show' | 'lineup' | 'group' | 'artist' | 'venue' | 'secret_badge' | 'badge_backfill' | 'show_import'
  | 'release' | 'release_matching' | 'invitation' | 'member_history' | 'account_consolidation' | 'discord_configuration' | 'timetable' | 'feature_setting' | 'data_import' | 'data_export'
  | 'member_permissions' | 'administrator' | 'feature_access' | 'correction' | 'account' | 'account_appeal'
export type AuditOperation = 'created' | 'updated' | 'deleted'

export interface AuditLineupEntry {
  id: string; name: string; billing: string | null; artist_id: string | null; artist: string | null
  /** Only an entry with no artist profile has its own artwork and Spotify link. */
  spotify_id?: string; spotify_url?: string; image?: string
}
export interface AuditPerson { id: string; name: string; username: string | null }
export interface AuditChange {
  entity_type: AuditEntityType
  entity_id: string
  entity_label: string
  entity_detail: string | null
  operation: AuditOperation
  changes: Record<string, unknown>
  replaced: { from: string; to: string }[] | null
  /** Set by the read route (FT-0326): whether the record still exists and can be opened by this administrator. Unset when not checked. */
  entity_present?: boolean
}
export interface AuditEvent {
  id: number
  occurred_at: string
  actor_kind: 'member' | 'system' | 'operator' | 'migration'
  actor_id: string | null
  actor_name: string | null
  actor_username: string | null
  actor_is_admin: boolean
  /** What allowed somebody who is not a full administrator to do it (V2.3.6). */
  permission?: string | null
  summary: { label: string; counts: Record<string, Partial<Record<AuditOperation, number>>> } | null
  changes: AuditChange[]
}
export interface AuditPage { events: AuditEvent[]; more: boolean; actors?: AuditPerson[] }

// -- Filters ------------------------------------------------------------------------------------------------------

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const date = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value)
}, 'Not a date')

export const AUDIT_EXCLUDE_MAX = 20

export const auditQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  record: z.enum(['show', 'group', 'artist', 'venue', 'secret_badge', 'badge_backfill', 'show_import', 'release', 'release_matching', 'invitation', 'member_history', 'account_consolidation', 'discord_configuration', 'feature_setting', 'data_import', 'data_export', 'member_permissions', 'administrator', 'feature_access', 'correction', 'account', 'account_appeal']).optional(),
  action: z.enum(['created', 'updated', 'deleted', 'import']).optional(),
  actor: z.string().uuid().optional(),
  // FT-0242: people whose changes are left out (comma-separated account ids in the address; up to 20). Events with no person
  // (the system, the operator, migrations) are never left out by this filter.
  exclude_actors: z.string().max(20 * 37).transform((value) => value.split(',').filter(Boolean))
    .pipe(z.array(z.string().uuid()).min(1).max(AUDIT_EXCLUDE_MAX)).optional(),
  from: day.optional(),
  to: day.optional(),
  entity: z.string().uuid().optional(),
  before_at: z.string().datetime({ offset: true }).optional(),
  before_id: z.string().regex(/^\d{1,15}$/).optional(),
}).strict().refine((q) => !q.before_at === !q.before_id, 'A page position needs both parts')

export type AuditQuery = z.infer<typeof auditQuerySchema>

/** The database filter. Dates are whole days in the application's time zone; the end day is included. */
export function auditFilter({ from, to, ...rest }: AuditQuery): Record<string, string | string[]> {
  const startOf = (value: string) => fromZonedTime(`${value}T00:00:00`, ADMIN_TIME_ZONE).toISOString()
  const nextDay = (value: string) => new Date(Date.parse(`${value}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
  // MIG-156, MIG-178: this version can show the kinds of record that came with the permissions and with accounts; without this word the database leaves them out.
  const filter: Record<string, string | string[]> = { kinds: 'all_and_accounts' }
  for (const [key, value] of Object.entries(rest)) if (value) filter[key] = value
  if (from) filter.from = startOf(from)
  if (to) filter.to = startOf(nextDay(to))
  return filter
}

// -- Wording ------------------------------------------------------------------------------------------------------

const FIELD_LABELS: Record<Exclude<AuditEntityType, 'lineup' | 'timetable'>, Record<string, string>> = {
  // Listed in the order they are shown.
  show: {
    title: 'Title', lifecycle_status: 'Status', date_time: 'Starts', time_local: 'Listed time', venue: 'Venue', venue_id: 'Linked venue', city: 'City',
    series_id: 'Group', ticket_provider: 'Ticket provider', ticket_url: 'Ticket link', spotify_url: 'Spotify link',
    apple_music_url: 'Apple Music link', google_photos_url: 'Photo album', poster_url: 'Poster', notes: 'Notes',
    // FT-0304: the recycling bin. A note only; the recycled columns themselves are not audited as values.
    recycled: 'Recycling bin', purged: 'Permanent deletion',
    // MIG-164: that Concert Day details, or a presale somebody else added, were changed, without the text.
    day_of: 'Concert Day details', presale: 'Presale of another member',
    // MIG-184: that an announcement of the show was asked for.
    discord_announcement: 'Discord announcement',
    // DR-557: pictures of artists without a record, moved to another folder of the store. Each is "artist · address".
    billing_pictures: 'Pictures in the billing',
  },
  // MIG-163: that a festival's look or information was changed, without the text. The two addresses only when pictures were moved (DR-557).
  group: { name: 'Name', type: 'Type', description: 'Description', artwork_url: 'Artwork', logo_url: 'Logo', banner_url: 'Banner', festival_look: 'Festival look', festival_information: 'Festival information' },
  artist: {
    artist_name: 'Name', disambiguation: 'Disambiguation', spotify_id: 'Spotify ID', spotify_url: 'Spotify link',
    // MAINT-20 (MIG-050): the Apple Music profile, an administrator-only link.
    apple_music_artist_id: 'Apple Music ID', apple_music_url: 'Apple Music link',
    // FT-0124: the SoundCloud profile, an administrator-only link.
    soundcloud_url: 'SoundCloud link',
    // FT-0383: the artist is marked as having no profile there.
    spotify_absent: 'Not on Spotify', apple_music_absent: 'Not on Apple Music', soundcloud_absent: 'Not on SoundCloud',
    image_url: 'Image', is_active: 'Release tracking',
    // FT-0138: the summary an artist merge records on the artist that stays.
    merged_artist: 'Merged artist', merged_entries: 'Lineup entries moved', merged_shows: 'Shows affected', merged_releases: 'Releases moved', merge_dropped: 'Not carried over',
  },
  // MAINT-22 (MIG-052): alternative names, and the summary a merge records on the venue that stays.
  // MIG-117: the Passport stamp design, by its title.
  venue: { name: 'Name', city: 'City', address: 'Address', image_url: 'Image', stamp_design: 'Passport stamp',
    time_zone: 'Time zone', region: 'Region', country: 'Country',
    // MIG-128: its place on the map and its guide. Notes are recorded as changed, without their text.
    latitude: 'Latitude', longitude: 'Longitude', coordinates_source: 'Source of the coordinates', coordinates_point: 'What the point marks', website_url: 'Website', directions_url: 'Directions page',
    stations: 'Stations nearby', transit_note: 'Transit tips', parking_places: 'Parking', parking_note: 'Parking tips', places_source: 'Source of stations and parking', entry_note: 'Bags and entry', access_note: 'Accessibility',
    aliases: 'Other names', merged_venue: 'Merged venue', shows_moved: 'Shows moved' },
  secret_badge: {
    name: 'Name', description: 'Description', spotify_id: 'Spotify artist ID', scope: 'Unlock type', image_url: 'Artwork',
    archived_at: 'Archived',
    // MAINT-19F (MIG-048): a revocation, its reason and counts only (no member is named).
    revoked_at: 'Revoked', revoked_reason: 'Reason', revoked_awards: 'Awards removed', revoked_members: 'Members affected',
    // MIG-049: the reason recorded when a revoked badge is reactivated (the revocation itself stays its own event).
    reactivation_reason: 'Reactivation reason',
  },
  // Counts only: no member or award is named (MAINT-12 §11.2).
  badge_backfill: { members: 'Members evaluated', awards: 'Awards added', failures: 'Members that failed' },
  // Counts only: the created records are listed as their own changes in the same event (MAINT-17).
  show_import: { shows: 'Shows created', venues: 'Venues created', artists: 'Artists created', groups: 'Groups created', posters: 'Posters stored' },
  data_import: { rows: 'Rows in the file', changed: 'Records changed', created: 'Records added' },
  data_export: { rows: 'Records exported' },
  // MAINT-21 (MIG-051): manual changes only; automatic links are summarized in the matching runs, not logged one by one.
  release: { apple_music_url: 'Apple Music link', apple_music_search: 'Automatic Apple Music search' },
  release_matching: { enabled: 'Automatic matching' },
  feature_setting: { audience: 'Availability', enabled: 'Available to members', check: 'Check', passed: 'Passed', note: 'Note', preview: 'Preview', alerts: 'Alerts to administrators', alert_test: 'Test message', spotify_refresh: 'Automatic refresh', spotify_wait: 'Spotify’s wait' },
  feature_access: { feature: 'Feature' },
  member_permissions: { permissions: 'Permissions' },
  administrator: {},
  correction: { state: 'Status', requests: 'Members who suggested it' },
  invitation: { token_issued_at: 'Signup link issued', expires_at: 'Link expires' },
  member_history: { association: 'Historical records' },
  account_consolidation: { basis: 'Common ownership verified by' },
  // Identifiers and settings only; no token or secret exists to record (FT-0317).
  account: { deletion_day: 'Deleted on', reason: 'Reason' },
  account_appeal: {},
  discord_configuration: { guild_id: 'Server id', channel_id: 'Channel id', role_id: 'Mention role id', announce_from: 'Announced from', time_zone: 'Time zone' },
}
const NOUN: Record<AuditEntityType, string> = {
  show: 'show', lineup: 'lineup', group: 'group', artist: 'artist', venue: 'venue', secret_badge: 'secret badge',
  badge_backfill: 'badge backfill', show_import: 'AI import', data_import: 'file import', data_export: 'export', release: 'release', release_matching: 'Apple Music matching',
  invitation: 'invitation', member_history: 'historical identity',
  account_consolidation: 'account consolidation', discord_configuration: 'Discord setting', timetable: 'times', feature_setting: 'feature setting',
  feature_access: 'feature access', member_permissions: 'permissions', administrator: 'administrator', correction: 'correction', account: 'account', account_appeal: 'appeal',
}
const VERB: Record<AuditOperation, string> = { created: 'Created', updated: 'Updated', deleted: 'Deleted' }
const IMAGE_FIELDS = new Set(['poster_url', 'artwork_url', 'image_url', 'logo_url', 'banner_url'])
const LINK_FIELDS = new Set(['ticket_url', 'spotify_url', 'apple_music_url', 'soundcloud_url', 'google_photos_url'])

const quoted = (label: string) => `“${label}”`
const RECORD_WORDS: Partial<Record<AuditEntityType, string>> = {
  show: 'show', group: 'group', artist: 'artist', venue: 'venue', secret_badge: 'secret badge', release: 'release', invitation: 'invitation',
  discord_configuration: 'Discord setting', feature_setting: 'feature setting',
}
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`

/** A show's calendar day, already computed in the application's time zone. */
export function formatAuditShowDate(value: string | null): string {
  if (!value) return ''
  return new Date(`${value}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' })
}

/** A member chooses their display name, so the unique username always goes with it: no name can pass for another. */
export function auditPersonLabel(name: string | null, username: string | null): string {
  return `${name || 'Unnamed member'} ${username ? `(@${username})` : '(no username)'}`
}

export function auditActorName(event: AuditEvent): string {
  if (event.actor_kind === 'migration') return 'Migration'
  if (event.actor_kind === 'operator') return 'Database operator'
  if (event.actor_kind === 'system') return 'System'
  return auditPersonLabel(event.actor_name, event.actor_username)
}

type Ref = { id: string; name: string }
const refName = (value: unknown) => (value && typeof value === 'object' ? (value as Ref).name : null)
const groupChange = (change: AuditChange) => change.changes.series_id as { from?: Ref; to?: Ref } | undefined
const onlyFields = (change: AuditChange, field: string) => change.operation === 'updated' && Object.keys(change.changes).join() === field

/** The record a change belongs to: a lineup and a timetable belong to their show. */
export const recordKey = (change: AuditChange) => `${change.entity_type === 'lineup' || change.entity_type === 'timetable' ? 'show' : change.entity_type}:${change.entity_id}`

export type AuditKind = 'created' | 'updated' | 'deleted' | 'import'
export interface AuditHeadline { title: string; detail: string; kind: AuditKind }

/** The one-line summary of an event: what happened, in words, and what it touched. */
export function auditHeadline(event: AuditEvent): AuditHeadline {
  if (event.actor_kind === 'migration' && event.summary) {
    return { title: event.summary.label, detail: importCounts(event.summary), kind: 'import' }
  }
  const of = (type: AuditEntityType) => event.changes.filter((change) => change.entity_type === type)
  const bulk = of('show_import')[0]
  if (bulk) {
    const count = (field: string) => Number((bulk.changes[field] as { to?: number } | undefined)?.to ?? 0)
    const created = [['venues', 'venue'], ['artists', 'artist'], ['groups', 'group']].filter(([field]) => count(field) > 0)
      .map(([field, one]) => `${plural(count(field), one)}`)
    // MIG-046 adds `updated`: existing shows enriched by the same run. Older events carry no such field.
    const added = count('shows')
    const updated = count('updated')
    const title = added && updated ? `Bulk imported ${plural(added, 'show')} and updated ${plural(updated, 'show')}`
      : updated ? `Bulk updated ${plural(updated, 'show')}` : `Bulk imported ${plural(added, 'show')}`
    return {
      title,
      detail: [created.length ? `New: ${created.join(', ')}` : 'No new venues, artists or groups',
        ...(count('posters') ? [`${plural(count('posters'), 'poster')} stored`] : [])].join(' · '),
      kind: 'created',
    }
  }
  const transfer = of('data_import')[0] ?? of('data_export')[0]
  if (transfer) {
    const count = (field: string) => Number((transfer.changes[field] as { to?: number } | undefined)?.to ?? 0)
    const what = transfer.entity_label.toLowerCase()
    return transfer.entity_type === 'data_export'
      ? { title: `Exported ${count('rows')} ${what}`, detail: '', kind: 'created' }
      : { title: `Imported a file of ${what}`, detail: [`${count('changed')} changed`, ...(count('created') ? [`${count('created')} added`] : [])].join(', '), kind: 'updated' }
  }
  const history = of('member_history')
  if (history.length) {
    const to = (history[0].changes.association as { to?: string }).to
    const subject = `${quoted(history[0].entity_label)}${history.length > 1 ? ` and ${history.length - 1} more` : ''}`
    return to === undefined
      ? { title: `Released the historical records of ${subject} from a member`, detail: '', kind: 'updated' }
      : { title: `Associated the historical records of ${subject} with a member`, detail: to === 'invitation' ? 'Through an approved invitation' : '', kind: 'updated' }
  }
  if (of('account_consolidation').length) return { title: 'Consolidated two accounts belonging to one member', detail: '', kind: 'updated' }
  const shows = of('show')
  const lineups = of('lineup')
  const records = new Set(event.changes.map(recordKey))
  const group = of('group')[0]
  const moves = shows.filter((change) => onlyFields(change, 'series_id'))

  if (group) {
    const released = moves.filter((change) => !groupChange(change)?.to).length
    return {
      title: `${VERB[group.operation]} group ${quoted(group.entity_label)}`,
      detail: group.operation === 'deleted' && released ? `${plural(released, 'show')} removed from the group`
        : group.operation === 'updated' ? fieldSummary(group) : '',
      kind: group.operation,
    }
  }
  if (moves.length && moves.length === event.changes.length) {
    const from = refName(groupChange(moves[0])?.from)
    const to = refName(groupChange(moves[0])?.to)
    const subject = moves.length === 1 ? quoted(moves[0].entity_label) : plural(moves.length, 'show')
    const title = to && from ? `Moved ${subject} from ${quoted(from)} to ${quoted(to)}`
      : to ? `Added ${subject} to ${quoted(to)}` : `Removed ${subject} from ${quoted(from ?? 'a group')}`
    return { title, detail: moves.length > 1 ? 'One action' : '', kind: 'updated' }
  }
  // MAINT-22: a venue merge is one event (the kept venue's note, each moved show, the removed venue): one headline.
  const merge = of('venue').find((change) => 'merged_venue' in change.changes)
  if (merge) {
    const from = (merge.changes.merged_venue as { to?: string }).to ?? 'a venue'
    const moved = Number((merge.changes.shows_moved as { to?: number } | undefined)?.to ?? 0)
    return { title: `Merged venue ${quoted(from)} into ${quoted(merge.entity_label)}`, detail: `${plural(moved, 'show')} moved`, kind: 'updated' }
  }
  // FT-0304 / FT-0310: moving shows to the recycling bin, restoring them, or deleting them for good: one headline for one or many.
  const bin = (field: string) => shows.length > 0 && shows.every((change) => field in change.changes)
  if (bin('purged') && shows.length === event.changes.filter((change) => change.entity_type !== 'lineup').length) {
    return { title: shows.length === 1 ? `Permanently deleted show ${quoted(shows[0].entity_label)}` : `Permanently deleted ${plural(shows.length, 'show')}`, detail: 'From the recycling bin', kind: 'deleted' }
  }
  if (bin('recycled') && shows.length === records.size) {
    const restored = (shows[0].changes.recycled as { from?: unknown }).from !== undefined
    const subject = shows.length === 1 ? `show ${quoted(shows[0].entity_label)}` : plural(shows.length, 'show')
    return {
      title: restored ? `Restored ${subject} from the recycling bin` : `Moved ${subject} to the recycling bin`,
      detail: shows.length > 1 ? 'One action' : formatAuditShowDate(shows[0].entity_detail), kind: restored ? 'created' : 'deleted',
    }
  }
  // FT-0138: an artist merge is one event (the kept artist's note and the removed artist): one headline.
  const artistMerge = of('artist').find((change) => 'merged_artist' in change.changes)
  if (artistMerge) {
    const from = (artistMerge.changes.merged_artist as { to?: string }).to ?? 'an artist'
    const count = (field: string) => Number((artistMerge.changes[field] as { to?: number } | undefined)?.to ?? 0)
    return {
      title: `Merged artist ${quoted(from)} into ${quoted(artistMerge.entity_label)}`,
      detail: [plural(count('merged_shows'), 'show'), plural(count('merged_releases'), 'release')].join(', ') + ' moved', kind: 'updated',
    }
  }
  if (records.size > 1) {
    // One or two kinds are named ("Changed 3 shows and 1 venue"); more would be a list, which opens below.
    const kinds = new Map<string, number>()
    for (const key of records) {
      const kind = RECORD_WORDS[key.slice(0, key.indexOf(':')) as AuditEntityType] ?? 'record'
      kinds.set(kind, (kinds.get(kind) ?? 0) + 1)
    }
    const named = kinds.size <= 2 ? [...kinds].map(([kind, count]) => plural(count, kind)).join(' and ') : `${records.size} records`
    return { title: `Changed ${named}`, detail: '', kind: 'updated' }
  }

  const show = shows[0]
  const lineup = lineups[0]
  // MIG-082: any member can change a show's times; the change belongs to the show, like its lineup.
  const timetable = of('timetable')[0]
  if (show || lineup || timetable) {
    const subject = show ?? lineup ?? timetable
    const date = formatAuditShowDate(subject.entity_detail)
    const named = `${quoted(subject.entity_label)}${date && subject.operation !== 'updated' ? ` (${date})` : ''}`
    if (!show) {
      if (!lineup) return { title: `Updated times of ${quoted(timetable.entity_label)}`, detail: timetableSummary(timetable) || date, kind: 'updated' }
      return { title: `Updated ${timetable ? 'lineup and times' : 'lineup'} of ${quoted(lineup.entity_label)}`, detail: date, kind: 'updated' }
    }
    const entries = lineup ? ((show.operation === 'deleted' ? lineup.changes.from : lineup.changes.to) as AuditLineupEntry[]).length : 0
    const detail = show.operation === 'updated' ? fieldSummary(show, [...(lineup ? ['Lineup'] : []), ...(timetable ? ['Times'] : [])])
      : entries ? `${plural(entries, 'lineup entry', 'lineup entries')} ${show.operation === 'deleted' ? 'removed' : 'added'}` : ''
    return { title: `${VERB[show.operation]} show ${named}`, detail, kind: show.operation }
  }

  const change = event.changes[0]
  if (change.entity_type === 'badge_backfill') {
    const count = (field: string) => Number((change.changes[field] as { to?: number } | undefined)?.to ?? 0)
    const failures = count('failures')
    return {
      title: 'Ran the badge backfill',
      detail: [plural(count('members'), 'member'), `${plural(count('awards'), 'award')} added`,
        ...(failures ? [`${plural(failures, 'failure')}`] : [])].join(', '),
      kind: 'created',
    }
  }
  if (change.entity_type === 'secret_badge' && 'revoked_at' in change.changes) {
    const reactivated = (change.changes.revoked_at as { to?: string }).to === undefined
    if (reactivated) {
      return { title: `Reactivated secret badge ${quoted(change.entity_label)}`, detail: 'No award was restored; evaluation awards it again', kind: 'updated' }
    }
    const count = (field: string) => Number((change.changes[field] as { to?: number } | undefined)?.to ?? 0)
    return {
      title: `Revoked secret badge ${quoted(change.entity_label)}`,
      detail: `${plural(count('revoked_awards'), 'award')} removed from ${plural(count('revoked_members'), 'member')}`,
      kind: 'deleted',
    }
  }
  if (change.entity_type === 'secret_badge' && onlyFields(change, 'archived_at')) {
    const archived = (change.changes.archived_at as { to?: string }).to !== undefined
    return { title: `${archived ? 'Archived' : 'Restored'} secret badge ${quoted(change.entity_label)}`, detail: '', kind: 'updated' }
  }
  if (change.entity_type === 'invitation' && 'token_issued_at' in change.changes) {
    const expires = (change.changes.expires_at as { to?: string } | undefined)?.to
    return { title: `Issued a new signup link for the invitation to ${quoted(change.entity_label)}`, detail: expires ? `The previous link stopped working. Expires ${formatAdminTimestamp(expires, expires)}` : 'The previous link stopped working', kind: 'updated' }
  }
  if (change.entity_type === 'discord_configuration') {
    return { title: `${change.operation === 'created' ? 'Set' : 'Changed'} the ${change.entity_label}`, detail: fieldSummary(change), kind: change.operation }
  }
  if (change.entity_type === 'feature_setting') {
    if ('check' in change.changes) {
      const passed = (change.changes.passed as { to?: boolean } | undefined)?.to === true
      const code = String((change.changes.check as { to?: string }).to ?? '')
      return { title: passed ? `Recorded check ${code} of ${change.entity_label} as passed` : `Cleared check ${code} of ${change.entity_label}`, detail: '', kind: 'updated' }
    }
    if ('spotify_refresh' in change.changes) return { title: `Turned ${(change.changes.spotify_refresh as { to?: boolean }).to ? 'on' : 'off'} the automatic ${change.entity_label}`, detail: '', kind: 'updated' }
    if ('spotify_wait' in change.changes) {
      const until = String((change.changes.spotify_wait as { from?: string }).from ?? '')
      return { title: 'Ended the wait Spotify had asked for', detail: until ? `It would have lasted until ${formatAdminTimestamp(until, until)}` : '', kind: 'updated' }
    }
    if (change.changes.alert_test) return { title: `Sent a test of ${change.entity_label}`, detail: '', kind: 'updated' }
    if ('alerts' in change.changes) return { title: `Turned ${(change.changes.alerts as { to?: boolean }).to ? 'on' : 'off'} ${change.entity_label}`, detail: '', kind: 'updated' }
    const audience = (change.changes.audience as { to?: string } | undefined)?.to
    if ('preview' in change.changes && !audience) {
      return { title: `${(change.changes.preview as { to?: boolean }).to ? 'Started' : 'Stopped'} previewing ${change.entity_label}`, detail: 'Members are not affected', kind: 'updated' }
    }
    if (audience === 'selected') return { title: `Turned on ${change.entity_label} for selected members`, detail: '', kind: 'updated' }
    const on = audience ? audience === 'everyone' : (change.changes.enabled as { to?: boolean } | undefined)?.to === true
    return { title: `Turned ${on ? 'on' : 'off'} ${change.entity_label}${audience === 'everyone' ? ' for everyone' : ''}`, detail: '', kind: 'updated' }
  }
  if (change.entity_type === 'feature_access') {
    const given = change.operation === 'created', feature = change.entity_detail ?? 'a feature'
    if (change.operation === 'updated') {
      const { from, to } = (change.changes.feature ?? {}) as { from?: string; to?: string }
      return { title: `Moved ${quoted(change.entity_label)} from ${from ?? 'a feature'} to ${to ?? 'a feature'}`, detail: '', kind: 'updated' }
    }
    return { title: given ? `Added ${quoted(change.entity_label)} to ${feature}` : `Removed ${quoted(change.entity_label)} from ${feature}`, detail: '', kind: change.operation }
  }
  if (change.entity_type === 'member_permissions') {
    const to = (change.changes.permissions as { to?: string[] } | undefined)?.to ?? []
    return { title: `${!to.length ? 'Removed administrative access from' : change.operation === 'created' ? 'Gave administrative access to' : 'Changed administrative access for'} ${quoted(change.entity_label)}`,
      detail: to.map(permissionLabel).join(', '), kind: change.operation }
  }
  if (change.entity_type === 'correction') {
    const [kind, topic] = String((change.changes.correction_about as { to?: string } | undefined)?.to ?? '').split('.')
    const declined = (change.changes.state as { to?: string } | undefined)?.to === 'declined'
    return { title: `${declined ? 'Declined' : 'Resolved'} a correction for ${quoted(change.entity_label)}`, detail: topicLabel(kind, topic), kind: 'updated' }
  }
  if (change.entity_type === 'account') return { title: accountTitle(change), detail: '', kind: 'updated' }
  if (change.entity_type === 'account_appeal') {
    const to = (field: string) => (change.changes[field] as { to?: string } | undefined)?.to
    return { title: `${to('state') === 'declined' ? 'Declined' : 'Resolved'} the appeal of ${quoted(change.entity_label)}`, detail: to('appeal_about') === 'deletion' ? 'About the deletion of their account' : 'About their suspension', kind: 'updated' }
  }
  if (change.entity_type === 'administrator') {
    return { title: `${quoted(change.entity_label)} ${change.operation === 'deleted' ? 'is no longer a full administrator' : 'became a full administrator'}`, detail: '', kind: change.operation }
  }
  if (change.entity_type === 'release_matching') {
    const on = (change.changes.enabled as { to?: boolean } | undefined)?.to === true
    return { title: `Turned ${on ? 'on' : 'off'} automatic Apple Music matching`, detail: '', kind: 'updated' }
  }
  if (change.entity_type === 'release' && 'apple_music_url' in change.changes) {
    const link = change.changes.apple_music_url as { from?: unknown; to?: unknown }
    const verb = link.from === undefined ? 'Linked' : link.to === undefined ? 'Removed the Apple Music link of' : 'Changed the Apple Music link of'
    const search = change.changes.apple_music_search as { to?: string } | undefined
    return {
      title: verb === 'Linked' ? `Linked release ${quoted(change.entity_label)} to Apple Music` : `${verb} release ${quoted(change.entity_label)}`,
      detail: search ? (search.to === 'off' ? "Set to Don't search" : 'Automatic search allowed again') : formatAuditShowDate(change.entity_detail),
      kind: 'updated',
    }
  }
  if (change.entity_type === 'release' && onlyFields(change, 'apple_music_search')) {
    const off = (change.changes.apple_music_search as { to?: string }).to === 'off'
    return { title: `${off ? "Set release" : 'Allowed automatic Apple Music search for'} ${quoted(change.entity_label)}${off ? " to Don't search" : ''}`, detail: formatAuditShowDate(change.entity_detail), kind: 'updated' }
  }
  if (change.entity_type === 'artist' && onlyFields(change, 'is_active')) {
    const on = (change.changes.is_active as { to?: boolean }).to === true
    return { title: `${on ? 'Started' : 'Stopped'} release tracking for ${quoted(change.entity_label)}`, detail: '', kind: 'updated' }
  }
  return {
    title: `${VERB[change.operation]} ${NOUN[change.entity_type]} ${quoted(change.entity_label)}`,
    detail: change.operation === 'updated' ? fieldSummary(change) : '',
    kind: change.operation,
  }
}

const METHOD_NAMES: Record<string, string> = { google: 'Google', discord: 'Discord', password: 'their password' }

/** One step about an account, in words. A member's own steps are told as theirs. */
function accountTitle({ changes, entity_label }: AuditChange): string {
  const who = quoted(entity_label), step = (field: string) => changes[field] as { from?: string | null; to?: string | null } | undefined
  const state = step('account_state'), deletion = step('deletion'), method = step('sign_in_method')
  if (state) return state.to === 'suspended' ? `Suspended ${who}` : `Lifted the suspension of ${who}`
  if (deletion) {
    if (deletion.to === 'planned by the member') return `${who} scheduled the deletion of their account`
    if (deletion.to === 'planned') return `Scheduled the deletion of ${who}`
    if (deletion.to === 'stopped at their request') return `Stopped the deletion of ${who} at their request`
    return deletion.from === 'planned by the member' ? `${who} kept their account` : `Stopped the deletion of ${who}`
  }
  if (method) return method.to ? `${who} connected ${METHOD_NAMES[method.to] ?? method.to}` : `${who} removed ${METHOD_NAMES[method.from ?? ''] ?? method.from}`
  if (step('deletion_review')) return `Let the deletion of ${who} go ahead`
  if (step('password_reset')) return `Sent ${who} a password reset email`
  return `Changed the account of ${who}`
}

function orderedFields(change: AuditChange): [string, string][] {
  if (change.entity_type === 'lineup' || change.entity_type === 'timetable') return []
  return Object.entries(FIELD_LABELS[change.entity_type]).filter(([field]) => field in change.changes)
}

function fieldSummary(change: AuditChange, extra: string[] = []): string {
  const fields = orderedFields(change)
  const names = fields.filter(([field]) => !(field === 'venue_id' && 'venue' in change.changes)).map(([, label]) => label)
  return [...names, ...extra].map((label, i) => (i === 0 || /^(Spotify|Apple)/.test(label) ? label : label.toLowerCase())).join(', ')
}

function importCounts(summary: NonNullable<AuditEvent['summary']>): string {
  const names: [string, string, string?][] = [['shows', 'show'], ['show_lineup', 'lineup entry', 'lineup entries'],
    ['show_series', 'group'], ['artists', 'artist'], ['venues', 'venue']]
  return names.flatMap(([table, one, many]) => {
    const counts = summary.counts[table]
    return counts ? [plural(Object.values(counts).reduce((sum, n) => sum + (n ?? 0), 0), one, many)] : []
  }).join(', ')
}

const COUNTED = new Set<AuditEntityType>(['badge_backfill', 'show_import', 'data_import', 'data_export'])
/** What a run counted, in words and figures; null for a change of a record. What it did not do is not listed. */
export function auditFigures(change: AuditChange): { label: string; value: string }[] | null {
  if (!COUNTED.has(change.entity_type)) return null
  return orderedFields(change).flatMap(([field, label]) => {
    const to = Number((change.changes[field] as { to?: unknown } | undefined)?.to ?? 0)
    return to > 0 || field === 'rows' ? [{ label, value: to.toLocaleString('en-US') }] : []
  })
}

/** Rows of an import's counts table. */
export function auditImportRows(summary: NonNullable<AuditEvent['summary']>) {
  const names: Record<string, string> = { shows: 'Shows', show_lineup: 'Lineup entries', show_series: 'Groups', artists: 'Artists', venues: 'Venues' }
  return Object.entries(names).filter(([table]) => summary.counts[table]).map(([table, label]) => ({
    label,
    created: summary.counts[table].created ?? 0,
    updated: summary.counts[table].updated ?? 0,
    deleted: summary.counts[table].deleted ?? 0,
  }))
}

// -- Field comparisons ---------------------------------------------------------------------------------------------

export type AuditValue = { text: string } | { image: string } | null
export interface AuditFieldRow { field: string; label: string; before: AuditValue; after: AuditValue; note: string | null; long: boolean }

/** Images are drawn only from the hosts the application already trusts; anything else is shown as text. */
export function isAuditImage(url: string): boolean {
  return isTrustedBlobUrl(url) || /^https:\/\/i\.scdn\.co\/[^\s]+$/.test(url)
}

/** The listed time is the start's own clock at the venue: in the start's row already, unless the venue is in another time zone. */
function repeatsStart(change: AuditChange): boolean {
  const start = change.changes.date_time as { from?: string; to?: string } | undefined
  const listed = change.changes.time_local as { from?: string; to?: string } | undefined
  if (!start || !listed) return false
  return (['from', 'to'] as const).every((side) => listed[side] === undefined || listed[side] === null
    || Boolean(start[side] && formatAdminTimestamp(start[side], '').includes(` ${clock12(String(listed[side]))}`)))
}

const AUDIENCE_TEXT: Record<string, string> = { nobody: 'Off', selected: 'Selected members', everyone: 'Everyone' }

function fieldValue(field: string, value: unknown): AuditValue {
  // Nothing stored means that the show takes place (FT-0293), and that is what changed to or from.
  if (field === 'lifecycle_status') return { text: STATUS_LABELS[value as LifecycleStatus] ?? 'Takes place' }
  if (value === undefined || value === null) return null
  if (field === 'passed') return { text: value === true ? 'Yes' : 'No' }
  if (field === 'state') return { text: { open: 'Pending', done: 'Resolved', declined: 'Declined' }[String(value)] ?? String(value) }
  if (field === 'audience') return { text: AUDIENCE_TEXT[String(value)] ?? String(value) }
  if (field === 'permissions' && Array.isArray(value)) return { text: value.length ? value.map((one) => permissionLabel(String(one))).join(', ') : 'None' }
  if (typeof value === 'boolean') return { text: value ? 'On' : 'Off' }
  if (Array.isArray(value)) return { text: value.length ? value.map(String).join(', ') : 'None' }
  // FT-0138: what an artist merge did not carry over, as the profile values it dropped (identifiers, never member data).
  if (field === 'merge_dropped' && typeof value === 'object') return { text: Object.entries(value as Record<string, unknown>).map(([key, dropped]) => `${key.replace(/_/g, ' ')}: ${String(dropped)}`).join('; ') }
  if (typeof value === 'object') return { text: refName(value) ?? 'Unknown' }
  const text = String(value)
  if (IMAGE_FIELDS.has(field) && isAuditImage(text)) return { image: text }
  if (field === 'date_time') return { text: formatAdminTimestamp(text, text) }
  if (field === 'time_local' && /^\d{2}:\d{2}/.test(text)) return { text: clock12(text) }
  if (field === 'ticket_provider') return { text: getTicketProvider(text)?.name ?? text }
  if (field === 'type') return { text: SERIES_TYPE_LABELS[text as keyof typeof SERIES_TYPE_LABELS] ?? text }
  if (field === 'scope') return { text: text === 'year' ? 'Yearly' : text === 'lifetime' ? 'Lifetime' : text }
  if (field === 'archived_at' || field === 'revoked_at' || field === 'token_issued_at' || field === 'expires_at') return { text: formatAdminTimestamp(text, text) }
  if (field === 'association') return { text: text === 'invitation' ? 'Associated through an invitation' : 'Associated by an administrator' }
  if (field === 'basis') return { text: text === 'signed_in_to_both' ? 'Signing in to both accounts' : 'A request from both addresses' }
  if (field === 'stamp_design') return { text: stampDesign(Number(value))?.title ?? text }
  if (field === 'apple_music_search') return { text: text === 'off' ? "Don't search" : 'Automatic' }
  return { text }
}

/** One row per recorded field of a show, group, artist, venue, secret badge or backfill summary. */
export function auditFieldRows(change: AuditChange): AuditFieldRow[] {
  const fields = orderedFields(change)
  const shown = repeatsStart(change) ? fields.filter(([field]) => field !== 'time_local') : fields
  return shown.map(([field, label]) => {
    const stored = change.changes[field] as { from?: unknown; to?: unknown; redacted?: boolean }
    if (stored.redacted) {
      const verb = stored.from === 'empty' ? 'Added' : stored.to === 'empty' ? 'Removed' : 'Edited'
      return { field, label, before: null, after: null, note: `${verb}. ${field === 'notes' ? 'Note' : label} text is not kept.`, long: false }
    }
    const before = fieldValue(field, stored.from)
    const after = fieldValue(field, stored.to)
    const hidden = (LINK_FIELDS.has(field) || IMAGE_FIELDS.has(field)) && stored.from !== undefined && stored.from === stored.to
    const long = [before, after].some((value) => value !== null && 'text' in value && value.text.length > 24)
    return { field, label, before, after, note: hidden ? 'Changed only in a part that is not kept.' : null, long }
  })
}

// -- Lineups -------------------------------------------------------------------------------------------------------

/** A sentence in parts, so the page can mark what left and what arrived without parsing text. */
export type AuditPart = string | { was: string } | { now: string }
export interface AuditLineupLine { key: string; parts: AuditPart[] }

export function auditLineupLines(change: AuditChange): AuditLineupLine[] {
  const before = (change.changes.from ?? []) as AuditLineupEntry[]
  const after = (change.changes.to ?? []) as AuditLineupEntry[]
  const old = new Map(before.map((entry) => [entry.id, entry]))
  const current = new Map(after.map((entry) => [entry.id, entry]))
  const replaced = new Map((change.replaced ?? []).map((pair) => [pair.to, pair.from]))
  const left = new Set(replaced.values())
  const billing = (entry: AuditLineupEntry) => (entry.billing ? ` (${entry.billing})` : '')
  const lines: AuditLineupLine[] = []
  const add = (key: string, ...parts: AuditPart[]) => lines.push({ key, parts })

  for (const entry of after) {
    const previous = old.get(entry.id)
    const source = old.get(replaced.get(entry.id) ?? '')
    if (source) add(`replaced-${entry.id}`, 'Replaced ', { was: source.name }, ' with ', { now: entry.name }, billing(entry))
    else if (!previous) add(`added-${entry.id}`, 'Added ', { now: entry.name }, billing(entry))
    if (!previous) continue
    if (previous.name !== entry.name) add(`name-${entry.id}`, 'Spelling corrected: ', { was: previous.name }, ' → ', { now: entry.name })
    if (previous.artist_id !== entry.artist_id) {
      if (!previous.artist_id) add(`artist-${entry.id}`, `Linked ${entry.name} to the artist profile `, { now: entry.artist ?? 'Unknown' })
      else if (!entry.artist_id) add(`artist-${entry.id}`, `Unlinked ${entry.name} from the artist profile `, { was: previous.artist ?? 'Unknown' })
      else add(`artist-${entry.id}`, `Artist profile corrected for ${entry.name}: `, { was: previous.artist ?? 'Unknown' }, ' → ', { now: entry.artist ?? 'Unknown' })
    }
    if (previous.billing !== entry.billing) {
      add(`billing-${entry.id}`, `Billing changed for ${entry.name}: `, { was: previous.billing ?? 'None' }, ' → ', { now: entry.billing ?? 'None' })
    }
    // Compared only while the entry has no profile on both sides; linking and unlinking are already said above.
    if (previous.artist_id || entry.artist_id) continue
    if (previous.image !== entry.image) add(`image-${entry.id}`, `Artwork changed for ${entry.name}`)
    if (previous.spotify_id !== entry.spotify_id || previous.spotify_url !== entry.spotify_url) {
      add(`spotify-${entry.id}`, `Spotify link changed for ${entry.name}: `,
        { was: previous.spotify_url ?? previous.spotify_id ?? 'None' }, ' → ', { now: entry.spotify_url ?? entry.spotify_id ?? 'None' })
    }
  }
  for (const entry of before) {
    if (!current.has(entry.id) && !left.has(entry.id)) add(`removed-${entry.id}`, 'Removed ', { was: entry.name }, billing(entry))
  }
  const kept = (list: AuditLineupEntry[], other: Map<string, AuditLineupEntry>) => list.filter((entry) => other.has(entry.id))
  const oldOrder = kept(before, current)
  const newOrder = kept(after, old)
  if (oldOrder.map((e) => e.id).join() !== newOrder.map((e) => e.id).join()) {
    add('order', 'Order changed from ', { was: oldOrder.map((e) => e.name).join(', ') }, ' to ', { now: newOrder.map((e) => e.name).join(', ') })
  }
  return lines
}

// -- Timetables ----------------------------------------------------------------------------------------------------

/** One timetable entry as recorded: what the page shows (type, name, stage, start, end), times as UTC instants. */
export interface AuditTimetableEntry { kind: 'doors' | 'set' | 'other'; label: string; stage?: string; starts_at: string; ends_at?: string }
export interface AuditTimetableCounts { added: number; changed: number; removed: number }

const timetableCounts = (change: AuditChange): AuditTimetableCounts => {
  const counts = (change.changes.counts ?? {}) as Partial<AuditTimetableCounts>
  return { added: counts.added ?? 0, changed: counts.changed ?? 0, removed: counts.removed ?? 0 }
}

/** "3 added, 1 changed, 1 removed": only the parts that happened. */
export function timetableSummary(change: AuditChange): string {
  const { added, changed, removed } = timetableCounts(change)
  return [added && `${added} added`, changed && `${changed} changed`, removed && `${removed} removed`].filter(Boolean).join(', ')
}

const KIND_WORDS = { doors: 'Doors', set: 'Set', other: 'Other' } as const
const timeRange = (entry: Pick<AuditTimetableEntry, 'starts_at' | 'ends_at'>) =>
  `${formatAuditClock(entry.starts_at)}${entry.ends_at ? `–${formatAuditClock(entry.ends_at)}` : ''}`
const timetableDescription = (entry: AuditTimetableEntry) => `${entry.label}${entry.stage ? ` (${entry.stage})` : ''}, ${timeRange(entry)}`

/** The lines of a timetable change: what was added, removed and changed, in the order recorded. */
export function auditTimetableLines(change: AuditChange): AuditLineupLine[] {
  const added = (change.changes.added ?? []) as AuditTimetableEntry[]
  const removed = (change.changes.removed ?? []) as AuditTimetableEntry[]
  const changed = (change.changes.changed ?? []) as { from: AuditTimetableEntry; to: AuditTimetableEntry }[]
  const lines: AuditLineupLine[] = []
  added.forEach((entry, i) => lines.push({ key: `added-${i}`, parts: ['Added ', { now: timetableDescription(entry) }] }))
  changed.forEach(({ from, to }, i) => {
    const parts: AuditPart[] = []
    const note = (text: string, was: string, now: string) => parts.push(...(parts.length ? ['; '] : []), `${text}: `, { was }, ' → ', { now })
    if (from.label !== to.label) note('Renamed', from.label, to.label)
    if (from.kind !== to.kind) note('Type', KIND_WORDS[from.kind] ?? from.kind, KIND_WORDS[to.kind] ?? to.kind)
    if ((from.stage ?? '') !== (to.stage ?? '')) note('Stage', from.stage ?? 'None', to.stage ?? 'None')
    if (timeRange(from) !== timeRange(to)) note('Time', timeRange(from), timeRange(to))
    lines.push({ key: `changed-${i}`, parts: [`${to.label}: `, ...parts] })
  })
  removed.forEach((entry, i) => lines.push({ key: `removed-${i}`, parts: ['Removed ', { was: timetableDescription(entry) }] }))
  return lines
}

// -- Days ----------------------------------------------------------------------------------------------------------

const eastern = new Intl.DateTimeFormat('en-CA', { timeZone: ADMIN_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' })
const clock = new Intl.DateTimeFormat('en-US', { timeZone: ADMIN_TIME_ZONE, hour: 'numeric', minute: '2-digit' })

export const formatAuditClock = (value: string) => clock.format(new Date(value))

/** Events under their day, newest first, in the application's time zone. */
export function auditDays(events: AuditEvent[], now = new Date()) {
  const today = eastern.format(now)
  const yesterday = eastern.format(new Date(Date.parse(`${today}T12:00:00Z`) - 86_400_000))
  const days: { day: string; label: string; events: AuditEvent[] }[] = []
  for (const event of events) {
    const key = eastern.format(new Date(event.occurred_at))
    if (days.at(-1)?.day !== key) {
      days.push({ day: key, label: key === today ? 'Today' : key === yesterday ? 'Yesterday' : formatAuditShowDate(key), events: [] })
    }
    days.at(-1)!.events.push(event)
  }
  return days
}

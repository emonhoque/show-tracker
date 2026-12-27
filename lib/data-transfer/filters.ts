// Which records an export holds (V2.2.5). Pure.
import { KINDS, asText, isEmpty, type TransferKind, type TransferRecord } from '@/lib/data-transfer/kinds'

export interface TransferFilter { key: string; label: string; keep: (record: TransferRecord) => boolean }
const missing = (field: string) => (record: TransferRecord) => isEmpty(record.values[field]) && !record.absent?.includes(field)
const all = (label: string): TransferFilter => ({ key: 'all', label, keep: () => true })

/** Artists marked as having no profile somewhere are not missing it. */
export const FILTERS: Record<TransferKind, readonly TransferFilter[]> = {
  artists: [all('All artists'), { key: 'missing-spotify', label: 'Missing Spotify', keep: missing('spotify') }, { key: 'missing-apple-music', label: 'Missing Apple Music', keep: missing('apple_music') },
    { key: 'missing-soundcloud', label: 'Missing SoundCloud', keep: missing('soundcloud') }],
  venues: [all('All venues'), { key: 'missing-region', label: 'Missing region or country', keep: (record) => isEmpty(record.values.region) || isEmpty(record.values.country) },
    { key: 'missing-time-zone', label: 'Missing time zone', keep: missing('time_zone') }, { key: 'missing-address', label: 'Missing address', keep: missing('address') },
    { key: 'missing-coordinates', label: 'Missing coordinates', keep: missing('coordinates') },
    { key: 'missing-guide', label: 'Missing transit and parking', keep: (record) => ['stations', 'transit_note', 'parking', 'parking_note'].every((field) => isEmpty(record.values[field])) }],
  groups: [all('All groups'), { key: 'missing-description', label: 'Missing description', keep: missing('description') }],
  shows: [all('All shows'), { key: 'upcoming', label: 'Upcoming', keep: (record) => !record.past }, { key: 'past', label: 'Past', keep: (record) => Boolean(record.past) },
    { key: 'missing-poster', label: 'Missing poster', keep: missing('poster') }, { key: 'missing-ticket-link', label: 'Upcoming without a ticket link', keep: (record) => !record.past && isEmpty(record.values.ticket_link) }],
  releases: [all('All releases'), { key: 'missing-apple-music', label: 'Missing Apple Music', keep: missing('apple_music') }],
}

/** The columns chosen at the start: the name, and everything an import can change. */
export const startFields = (kind: TransferKind): Set<string> => new Set([
  ...KINDS[kind].fields.filter((field) => field.column).map((field) => field.key), ...(kind === 'shows' ? ['title', 'date', 'venue', 'lineup'] : kind === 'releases' ? ['title', 'artist'] : []),
])

/** The distinct values of a column, sorted: the choices of a second filter. */
export const choicesOf = (records: readonly TransferRecord[], field: string): string[] =>
  [...new Set(records.map((record) => asText(record.values[field])).filter(Boolean))].sort((a, b) => a.localeCompare(b))

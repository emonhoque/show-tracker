import { memberIdentityKey } from '@/lib/rsvp-attendance'
import type { TicketStatus } from '@/lib/tickets'
import type { MemberIdentity, MerchItem, RSVPSummary, Show } from '@/lib/types'
import type { AuditChange, AuditEvent } from '@/lib/audit'

/* Synthetic data for the dev-only UI Kit. Nothing here is real or private. */

export const syntheticMerch: MerchItem[] = [
  {
    id: 'kit-1', user_id: 'kit', artist_name: 'Example Artist', name: 'Tour Tee', category: 'shirt',
    variant: 'Large, Black', quantity: 1, condition: 'new', currency: 'USD', purchase_price_minor: 3500,
    is_signed: true, is_limited_edition: false, is_custom: false, created_at: '', updated_at: '',
    show: { id: 's1', title: 'Sample Festival', date_time: '2026-01-01T00:00:00Z', venue: 'Sample Arena' },
  },
  {
    id: 'kit-2', user_id: 'kit', artist_name: 'Another Act With A Rather Long Name', name: 'First Press Vinyl, Limited Colour Variant',
    category: 'vinyl', quantity: 2, condition: 'sealed', currency: 'USD', purchase_price_minor: 4200,
    is_signed: false, is_limited_edition: true, is_custom: true, created_at: '', updated_at: '',
  },
  {
    id: 'kit-3', user_id: 'kit', artist_name: 'Example Artist', name: 'Festival Poster', category: 'poster',
    quantity: 1, condition: 'new', currency: 'USD', purchase_price_minor: 2500, purchase_source: 'online', purchase_date: '2026-02-03',
    is_signed: false, is_limited_edition: false, is_custom: false, notes: 'Needs a frame.', created_at: '', updated_at: '',
  },
  {
    id: 'kit-4', user_id: 'kit', artist_name: 'Third Act', name: 'Enamel Pin', category: 'pin',
    quantity: 1, condition: 'new', currency: 'USD', purchase_source: 'gift',
    is_signed: false, is_limited_edition: false, is_custom: false, created_at: '', updated_at: '',
  },
]

export const syntheticShow: Show = {
  id: 'kit-show',
  title: 'Sample Festival Night',
  venue: 'Sample Arena',
  city: 'Example City',
  date_time: '2027-06-12T23:00:00Z',
  time_local: '19:00',
  ticket_url: 'https://example.com/tickets',
  ticket_provider: 'ticketmaster',
  show_artists: [],
  created_at: '2026-01-01T00:00:00Z',
}

const kitMember = (n: number, displayName: string, photo?: 1 | 2 | 3 | 4, ticketStatus?: TicketStatus): MemberIdentity => ({
  userId: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  displayName,
  avatarUrl: photo ? `/dev-ui-kit/avatar-${photo}.svg` : null,
  ...(ticketStatus ? { ticketStatus } : {}),
})
/** An unclaimed historical response: no account, so no UUID and no photo. */
const kitLegacy = (displayName: string): MemberIdentity => ({ userId: null, displayName, avatarUrl: null })

export const syntheticRsvps: RSVPSummary = {
  going: [kitMember(1, 'Alex', 1), kitMember(2, 'Sam')],
  maybe: [kitMember(3, 'Jordan', 2)],
  not_going: [],
}

/** Attendance scenarios for the show-card frame. All names and photos are synthetic. */
export const syntheticAttendanceScenarios: ReadonlyArray<{
  id: string
  label: string
  show: Show
  rsvps: RSVPSummary
  isPast?: boolean
}> = [
  {
    id: 'mixed', label: 'Photos, initials fallbacks and all three groups', show: syntheticShow,
    rsvps: {
      // Community ticket status: Secured, Not yet, and Unspecified (no mark). Past shows and Not going never show it.
      going: [kitMember(1, 'Alex', 1, 'secured'), kitMember(2, 'Sam', undefined, 'not_yet'), kitMember(4, 'Riley', 3)],
      maybe: [kitMember(3, 'Jordan', 2, 'secured'), kitMember(5, 'Casey')],
      not_going: [kitMember(6, 'Morgan', 4)],
    },
  },
  {
    id: 'long-names', label: 'Long display names wrap naturally',
    show: { ...syntheticShow, id: 'kit-long', title: 'A Show With A Very Long Title That Needs To Wrap Across Lines' },
    rsvps: {
      going: [kitMember(7, 'Alexandria Montgomery-Featherstonehaugh', 1), kitMember(8, 'Sam', 2), kitMember(9, 'Wolfeschlegelsteinhausenbergerdorff-Test')],
      maybe: [kitMember(10, 'Jean-Baptiste Emmanuel Zorg', 3)],
      not_going: [],
    },
  },
  {
    id: 'large-group', label: 'Large attendance groups', show: { ...syntheticShow, id: 'kit-large', title: 'Sold-out Warehouse Night' },
    rsvps: {
      going: ['Alex', 'Blake', 'Cam', 'Dana', 'Eli', 'Fran', 'Gray', 'Harper', 'Indy', 'Jules', 'Kai', 'Lee']
        .map((name, i) => kitMember(20 + i, name, i % 3 === 0 ? ((i / 3 + 1) as 1 | 2 | 3 | 4) : undefined)),
      maybe: ['Mika', 'Noa', 'Oak', 'Pax'].map((name, i) => kitMember(40 + i, name, i === 1 ? 2 : undefined)),
      not_going: ['Quin', 'Rae', 'Sky'].map((name, i) => kitMember(50 + i, name)),
    },
  },
  {
    id: 'legacy', label: 'Unclaimed legacy identities beside claimed members',
    show: { ...syntheticShow, id: 'kit-legacy', title: 'Archive Night' },
    rsvps: {
      going: [kitLegacy('Legacy Guest'), kitMember(1, 'Alex', 1), kitLegacy('Old Friend')],
      maybe: [kitLegacy('Another Legacy Name')],
      not_going: [],
    },
  },
  {
    id: 'duplicate-names', label: 'Duplicate display names stay separate people',
    show: { ...syntheticShow, id: 'kit-dupes', title: 'Same Name, Different People' },
    rsvps: {
      going: [kitMember(60, 'Sam', 1), kitMember(61, 'Sam', 4), kitLegacy('Sam')],
      maybe: [kitMember(62, 'Jordan', 2), kitMember(63, 'Jordan')],
      not_going: [],
    },
  },
  {
    id: 'past', label: 'Past show attendance', isPast: true,
    show: { ...syntheticShow, id: 'kit-past', title: 'Last Season Finale', date_time: '2026-01-12T23:00:00Z' },
    rsvps: { going: [kitMember(1, 'Alex', 1), kitMember(3, 'Jordan', 2), kitLegacy('Legacy Guest')], maybe: [], not_going: [] },
  },
  {
    id: 'empty', label: 'No responses yet', show: { ...syntheticShow, id: 'kit-empty', title: 'Brand New Announcement' },
    rsvps: { going: [], maybe: [], not_going: [] },
  },
]

export const searchSample = [
  'Alpha Sunrise', 'Blue Hour Collective', 'Café Del Mar', 'Delta Pulse', 'Echo Chamber', 'Foxglove Parade',
]

/** Distinct attendees across the scenarios, as the Shows page derives them for the people filter. */
export const syntheticAttendees: MemberIdentity[] = Array.from(new Map(
  syntheticAttendanceScenarios.flatMap(({ rsvps }) => Object.values(rsvps).flat())
    .map((member) => [memberIdentityKey(member), member]),
).values()).slice(0, 8)

const lineupEntry = (id: string, name: string, billing: string, artist: string | null = null) =>
  ({ id, name, billing, artist, artist_id: artist ? `artist-${artist}` : null })
const auditEvent = (id: number, hoursAgo: number, actor: string | null, changes: AuditChange[], extra: Partial<AuditEvent> = {}): AuditEvent => ({
  id, occurred_at: new Date(Date.UTC(2027, 2, 6, 21) - hoursAgo * 3_600_000).toISOString(), actor_kind: 'member',
  actor_id: actor, actor_name: actor, actor_username: actor?.toLowerCase().replace(/ /g, '_') ?? null, actor_is_admin: false, summary: null, changes, ...extra,
})

/** Invented audit events: an edit with a lineup, a bulk group change, a deletion and an import summary. */
export const syntheticAuditEvents: AuditEvent[] = [
  auditEvent(5, 0, 'Alex Rivera', [
    { entity_type: 'data_import', entity_id: 'import-1', entity_label: 'Shows', entity_detail: 'corrections.json', operation: 'created', replaced: null, changes: { rows: { to: 14 }, changed: { to: 3 } } },
    {
      entity_type: 'show', entity_id: '0b000000-0000-4000-8000-000000000011', entity_label: 'Harbor Night One', entity_detail: '2019-06-12', operation: 'updated', replaced: null, entity_present: true,
      changes: { date_time: { from: '2019-06-12T23:00:00Z', to: '2019-06-13T00:00:00Z' }, time_local: { from: '19:00', to: '20:00' } },
    },
    {
      entity_type: 'lineup', entity_id: '0b000000-0000-4000-8000-000000000011', entity_label: 'Harbor Night One', entity_detail: '2019-06-12', operation: 'updated', replaced: [],
      changes: { from: [lineupEntry('a', 'Mira Vale', 'Headliner')], to: [lineupEntry('a', 'Mira Vale', 'Headliner'), lineupEntry('b', 'Glass Harbor', 'Support'), lineupEntry('c', 'Neon Orchard', 'Local')] },
    },
    { entity_type: 'show', entity_id: '0b000000-0000-4000-8000-000000000012', entity_label: 'Old Wharf Opening', entity_detail: '2018-10-05', operation: 'updated', replaced: null, entity_present: true, changes: { venue: { from: 'Old Warf', to: 'Old Wharf' } } },
    { entity_type: 'show', entity_id: '0b000000-0000-4000-8000-000000000013', entity_label: 'Night Signals', entity_detail: '2017-02-18', operation: 'updated', replaced: null, entity_present: true, changes: { title: { from: 'Night Signal', to: 'Night Signals' } } },
  ]),
  auditEvent(4, 0, 'Alex Rivera', [
    {
      entity_type: 'show', entity_id: 'show-1', entity_label: 'Night Signals at Town Hall', entity_detail: '2027-03-05', operation: 'updated', replaced: null,
      changes: {
        venue: { from: 'Town Hall', to: 'Lantern Room' },
        ticket_url: { from: 'https://www.axs.com/events/412345/night-signals-tickets', to: 'https://tix.example.net/…' },
        notes: { redacted: true, from: 'set', to: 'set' },
      },
    },
    {
      entity_type: 'lineup', entity_id: 'show-1', entity_label: 'Night Signals at Town Hall', entity_detail: '2027-03-05', operation: 'updated',
      replaced: [{ from: 'a', to: 'e' }],
      changes: {
        from: [lineupEntry('a', 'The Paper Kites Club', 'Support'), lineupEntry('b', 'Mira Vale', 'Support'), lineupEntry('c', 'Neon Orchard', 'Local')],
        to: [lineupEntry('e', 'Glass Harbor', 'Support'), lineupEntry('b', 'Mira Vail', 'Support'), lineupEntry('c', 'Neon Orchard', 'Local', 'Neon Orchard'), lineupEntry('d', 'Sunday Static', 'Local')],
      },
    },
  ]),
  auditEvent(3, 3, 'Sam Okafor', ['Harbor Night One', 'Harbor Night Two', 'Harbor Night Three'].map((title, i) => ({
    entity_type: 'show' as const, entity_id: `show-${i + 2}`, entity_label: title, entity_detail: '2027-06-12', operation: 'updated' as const, replaced: null,
    changes: { series_id: { to: { id: 'group-1', name: 'Harbor Lights 2027' } } },
  }))),
  auditEvent(2, 26, 'Jordan Lee', [{
    entity_type: 'show', entity_id: 'show-9', entity_label: 'Old Wharf Opening', entity_detail: '2025-06-12', operation: 'deleted', replaced: null,
    changes: { title: { from: 'Old Wharf Opening' }, venue: { from: 'Old Wharf' } },
  }], { actor_is_admin: true }),
  auditEvent(1, 60, null, [], {
    actor_kind: 'migration',
    summary: { label: 'V1 data import', counts: { shows: { created: 214 }, show_lineup: { created: 388 }, artists: { created: 142 }, venues: { created: 51 } } },
  }),
]

import { memberIdentityKey } from '@/lib/rsvp-attendance'
import type { TicketStatus } from '@/lib/tickets'
import type { MemberIdentity, MerchItem, MerchStats, RSVPSummary, Show } from '@/lib/types'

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
]

export const syntheticStats: MerchStats = {
  totalItems: 12, totalQuantity: 15, totalSpent: 41250, categoryBreakdown: {},
  topArtist: { name: 'Example Artist', count: 4 }, signedCount: 3, limitedEditionCount: 2, customCount: 1,
}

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

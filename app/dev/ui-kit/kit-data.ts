import type { MerchItem, MerchStats, RSVPSummary, Show } from '@/lib/types'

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
  show_artists: [],
  created_at: '2026-01-01T00:00:00Z',
}

export const syntheticRsvps: RSVPSummary = { going: ['Alex', 'Sam'], maybe: ['Jordan'], not_going: [] }

export const searchSample = [
  'Alpha Sunrise', 'Blue Hour Collective', 'Café Del Mar', 'Delta Pulse', 'Echo Chamber', 'Foxglove Parade',
]

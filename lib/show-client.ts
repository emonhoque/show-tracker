import type { RSVPSummary } from '@/lib/types'

/**
 * Re-reads one show's community attendance (names, statuses and the shared ticket indicator). Used after a
 * member's own RSVP or ticket change, by every surface that lists shows. Null when the read fails.
 */
export async function fetchShowRsvps(showId: string): Promise<RSVPSummary | null> {
  try {
    const response = await fetch(`/api/rsvps/${showId}`, { headers: { 'Cache-Control': 'no-cache' } })
    return response.ok ? await response.json() as RSVPSummary : null
  } catch (error) {
    console.error(`Error updating RSVPs for show ${showId}:`, error)
    return null
  }
}

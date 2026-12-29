import { afterRsvp, type MyTicket } from '@/lib/tickets'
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

/** Saves the member's own guest count for a show (FT-0315); 0 clears it. Returns the stored count, or throws a readable Error. */
export async function saveMyGuests(showId: string, guests: number): Promise<number> {
  const response = await fetch(`/api/shows/${showId}/guests`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ guests }),
  })
  const data = await response.json().catch(() => ({})) as { guests?: number; error?: string }
  if (!response.ok || typeof data.guests !== 'number') throw new Error(data.error || 'Could not save guests')
  return data.guests
}

type ShowState = { myStatus?: 'going' | 'maybe' | 'not_going' | null; myTicket?: MyTicket; myGuests?: number; reconfirm?: boolean }

/** Where a screen that lists shows keeps them; each screen supplies its own storage. */
export interface ShowUpdateTargets<S extends ShowState> {
  /** Changes one show wherever the screen holds it. Used for an RSVP, and for a ticket unless `patchSavedTicket` is given. */
  patchShow: (showId: string, change: (show: S) => S) => void
  /** Narrower than `patchShow`: the Shows page applies a saved ticket to upcoming shows only. */
  patchSavedTicket?: (showId: string, change: (show: S) => S) => void
  /** Keeps the re-read community attendance of one show. */
  storeAttendance: (showId: string, rsvps: RSVPSummary) => void
}

/**
 * What a screen with a list of shows does after the member's RSVP or ticket is saved (the per-card calls are in
 * `useShowInteractions`): patch the show, apply `afterRsvp`, then re-read its attendance so the names and the
 * community ticket indicator match. Nothing here saves anything; it runs only after a successful save.
 */
export function showUpdates<S extends ShowState>({ patchShow, patchSavedTicket = patchShow, storeAttendance }: ShowUpdateTargets<S>) {
  const refreshAttendance = async (showId: string) => {
    const rsvps = await fetchShowRsvps(showId)
    if (rsvps) storeAttendance(showId, rsvps)
  }
  return {
    refreshAttendance,
    /** `adjust` is for what a screen derives from the answer besides the ticket (artist pages clear Seen by me). */
    updateRsvp: async (showId: string, status: ShowState['myStatus'], adjust?: (show: S) => S) => {
      patchShow(showId, show => {
        // Any answer settles the question whether the last one still holds on the new day of a moved show.
        const next = show.reconfirm ? { ...afterRsvp(show, status ?? null), reconfirm: false } : afterRsvp(show, status ?? null)
        return adjust ? adjust(next) : next
      })
      await refreshAttendance(showId)
    },
    /** A saved ticket record replaces the member's own copy; nothing here touches the RSVP. */
    updateTicket: async (showId: string, myTicket: MyTicket) => {
      patchSavedTicket(showId, show => ({ ...show, myTicket }))
      await refreshAttendance(showId)
    },
    /** A saved guest count (FT-0315, 0 for none) replaces the member's own; the names and the guests total are re-read. */
    updateGuests: async (showId: string, myGuests: number) => {
      patchShow(showId, show => ({ ...show, myGuests }))
      await refreshAttendance(showId)
    },
  }
}

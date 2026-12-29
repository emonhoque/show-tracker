import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { AttendedFact } from '@/lib/goals'
import { readAttendedFacts, readShowFacts } from '@/lib/goals.server'
import type { CardFacts } from '@/lib/journal/document'
import { cityCode } from '@/lib/passport-codes'
import { stampSpec } from '@/lib/passport-stamps'
import { showDay } from '@/lib/show-calendar'

/** What a card says about its show, from the same facts as the Passport and the goals: the day at the venue, and the artists the member saw. */
export function cardFacts({ show, day, venue, place, people }: AttendedFact): CardFacts {
  const city = place?.city ?? show?.city ?? ''
  return {
    showName: show?.title ?? '',
    day,
    venue: place?.venueName ?? show?.venue ?? '',
    city,
    code: cityCode(city, place?.country),
    artists: (people ?? []).map(({ name }) => name),
    // A venue that is only written on the show has a stamp too, chosen from its name as in the Passport.
    stamp: venue ? stampSpec(venue, place?.stampDesign).design : null,
  }
}

export interface CardShow { showId: string; facts: CardFacts; posterUrl: string | null }

/** The shows the member went to, newest first. */
export async function readCardShows(db: SupabaseClient, userId: string, now: Date): Promise<CardShow[]> {
  return (await readAttendedFacts(db, userId, now)).map((fact) => ({ showId: fact.id, facts: cardFacts(fact), posterUrl: fact.show?.poster_url ?? null })).reverse()
}

/**
 * One show as it is now, whatever the member answers today; null when nobody sees it any more, and when it has not taken place: it was postponed,
 * cancelled or moved to a day still to come after the card was made. The card then keeps what it says, and follows the show again once that day
 * has come. A new card needs the show to have taken place, which the database checks as well (public.save_journal_card).
 */
export async function readCardShow(db: SupabaseClient, userId: string, showId: string): Promise<CardShow | null> {
  const fact = await readShowFacts(db, userId, showId)
  if (!fact || fact.day > showDay(new Date(), fact.show?.time_zone)) return null
  return { showId, facts: cardFacts(fact), posterUrl: fact.show?.poster_url ?? null }
}

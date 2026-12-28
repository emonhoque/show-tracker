import type { OwnBucketList } from '@/lib/bucket-list.server'
import type { AttendedFact } from '@/lib/goals'
import type { CardFacts } from '@/lib/journal/document'
import type { StubShow } from './client'
import type { Found } from './festival'
import { visitsOf } from './stub'

// What Studio is made from, out of the facts the Passport, the goals and the Journal already read. No query and no count of its own.

/** Every show the member went to, newest first, as a stub prints it. `factsOf` is the Journal's (lib/journal/server/facts.server.ts), so that a card and a stub of one night say the same. */
export function stubShows(attended: readonly AttendedFact[], factsOf: (fact: AttendedFact) => CardFacts): StubShow[] {
  const visits = visitsOf(attended.map(({ id, day, startsAt, venue, people }) => ({ showId: id, day, startsAt, venue, artists: people ?? [] })))
  return attended.map((fact) => ({ showId: fact.id, facts: { ...factsOf(fact), ...visits.get(fact.id)! }, posterUrl: fact.show?.poster_url ?? null }))
    .sort((a, b) => b.facts.no - a.facts.no)
}

/** The artists the member still wants to see, for a lineup. One they have seen since is already among the artists of their shows. */
export const wantedArtists = ({ entries }: { entries: ReadonlyArray<Pick<OwnBucketList['entries'][number], 'artist_id' | 'artist_name' | 'completed_at'>> }): Found[] =>
  entries.filter(({ completed_at }) => !completed_at).map(({ artist_id, artist_name }) => ({ name: artist_name, artist: artist_id }))

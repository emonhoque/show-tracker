import type { CardSummary } from '@/lib/journal/client'
import type { Studio, StubShow } from './client'

// What Studio shows of everything the member made, and what is still to be made.

/** Each kind for itself, the newest first: a card and a stub by the night they are from, a festival, which has no day of its own, by when it was begun. */
export function newestFirst<Card extends Pick<CardSummary, 'id' | 'facts'>>(cards: readonly Card[], { stubs, festivals }: Pick<Studio, 'stubs' | 'festivals'>) {
  return {
    cards: [...cards].sort((a, b) => b.facts.day.localeCompare(a.facts.day) || a.id.localeCompare(b.id)),
    stubs: [...stubs].sort((a, b) => b.facts.day.localeCompare(a.facts.day) || b.facts.no - a.facts.no),
    festivals: [...festivals].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id)),
  }
}

/** The tickets that are still whole: shows without a stub, the newest first. */
export const wholeTickets = ({ shows, stubs }: Pick<Studio, 'shows' | 'stubs'>): StubShow[] => {
  const torn = new Set(stubs.map(({ showId }) => showId))
  return shows.filter(({ showId }) => !torn.has(showId))
}

/** How often the member saw each artist, for a lineup from their own history. */
export function seenArtists(shows: readonly StubShow[]): { name: string; times: number }[] {
  const seen = new Map<string, number>()
  for (const { facts } of shows) for (const name of new Set(facts.artists)) seen.set(name, (seen.get(name) ?? 0) + 1)
  return [...seen].map(([name, times]) => ({ name, times })).sort((a, b) => b.times - a.times || a.name.localeCompare(b.name))
}

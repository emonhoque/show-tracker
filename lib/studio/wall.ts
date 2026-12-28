import type { CardSummary } from '@/lib/journal/client'
import type { KeptFestival, KeptStub, Studio, StubShow } from './client'

// The front page of Studio: everything the member made, by the year it belongs to. What was made for the same night hangs together, a card with its stub.

export type Hung =
  | { kind: 'night'; key: string; day: string; card: CardSummary | null; stub: KeptStub | null }
  | { kind: 'festival'; key: string; day: string; festival: KeptFestival }

/** A night by its day at the venue; a dream festival, which has no day of its own, by the day it was begun. The newest first. */
export function wallOf(cards: readonly CardSummary[], { stubs, festivals }: Pick<Studio, 'stubs' | 'festivals'>): [year: string, Hung[]][] {
  const byShow = new Map(stubs.flatMap((stub) => (stub.showId ? [[stub.showId, stub] as const] : []))), used = new Set<string>()
  const hung: Hung[] = cards.map((card) => {
    const stub = (card.showId && byShow.get(card.showId)) || null
    if (stub) used.add(stub.id)
    return { kind: 'night', key: card.id, day: card.facts.day, card, stub }
  })
  for (const stub of stubs) if (!used.has(stub.id)) hung.push({ kind: 'night', key: stub.id, day: stub.facts.day, card: null, stub })
  for (const festival of festivals) hung.push({ kind: 'festival', key: festival.id, day: festival.createdAt.slice(0, 10), festival })
  hung.sort((a, b) => b.day.localeCompare(a.day) || a.key.localeCompare(b.key))
  const years = new Map<string, Hung[]>()
  for (const one of hung) { const year = one.day.slice(0, 4); years.set(year, [...(years.get(year) ?? []), one]) }
  return [...years]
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

/** What takes one place on the wall. Stubs without a card are small, so up to three of them share a place, as long as they follow each other. */
export type Cell = Exclude<Hung, { kind: 'night' }> | (Extract<Hung, { kind: 'night' }> & { card: CardSummary }) | { kind: 'stubs'; key: string; stubs: KeptStub[] }
export function cellsOf(hung: readonly Hung[]): Cell[] {
  const cells: Cell[] = []
  for (const one of hung) {
    const last = cells.at(-1)
    if (one.kind === 'festival') cells.push(one)
    else if (one.card) cells.push({ ...one, card: one.card })
    else if (one.stub && last?.kind === 'stubs' && last.stubs.length < 3) last.stubs.push(one.stub)
    else if (one.stub) cells.push({ kind: 'stubs', key: one.key, stubs: [one.stub] })
  }
  return cells
}

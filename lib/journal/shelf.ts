import type { CardShow, CardSummary, Journal, JournalApi, JournalView } from './client'

// The answer of the server about the whole Journal, kept in memory while the page is open and nowhere else. The addresses of the pictures in it
// open for an hour and are new in every answer, so asking again would load every picture again: one answer serves for fifty minutes.

const FRESH_MS = 50 * 60_000

let shelf: { member: string; at: number; journal: Journal } | null = null
let asking: { member: string; answer: Promise<Journal> } | null = null

export const shelved = (member: string): Journal | null => (shelf?.member === member && Date.now() - shelf.at < FRESH_MS ? shelf.journal : null)

export async function readShelf(member: string, api: JournalApi): Promise<Journal> {
  const here = shelved(member)
  if (here) return here
  if (asking?.member === member) return asking.answer
  const answer = api.journal().then((journal) => { if (asking?.answer === answer) shelf = { member, at: Date.now(), journal }; return journal })
  asking = { member, answer }
  try { return await answer } finally { if (asking?.answer === answer) asking = null }
}
export function forgetShelf() { shelf = null; asking = null }

const change = (member: string, next: (journal: Journal) => Journal) => { if (shelf?.member === member) shelf = { ...shelf, journal: next(shelf.journal) }; else forgetShelf() }

/** A card was saved: it stands on the shelf with the picture that was just made. With a full store everything is asked again, because it may have room now. */
export function shelveCard(member: string, card: CardSummary) {
  if (shelf?.member === member && !shelf.journal.storage.photosAllowed) { forgetShelf(); return }
  change(member, (journal) => ({
    ...journal,
    cards: [...journal.cards.filter(({ id }) => id !== card.id), card].sort((a, b) => b.facts.day.localeCompare(a.facts.day) || a.id.localeCompare(b.id)),
    shows: journal.shows.filter(({ showId }) => showId !== card.showId),
  }))
}
/** A card was deleted: its show, if there is still one, waits for a card again. That list is the server's to make, so everything is asked again. */
export const unshelveCard = () => forgetShelf()
export const shelveView = (member: string, view: JournalView) => change(member, (journal) => ({ ...journal, view }))

export const showOnShelf = (member: string, showId: string | null): CardShow | undefined => (showId ? shelved(member)?.shows.find((show) => show.showId === showId) : undefined)

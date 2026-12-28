import 'server-only'
import { textOf, type CardFacts, type CardLayout } from '@/lib/journal/document'
import { byDate, readOwn, type ReadSection } from '@/lib/personal-export/own.server'

/**
 * The words of every card (FT-0077), also of a card whose show was deleted for good, and whatever the switch and the member's own choice say. The
 * pictures are a download of their own: this file is text.
 */
export const readJournalSection: ReadSection = async (own) => {
  const cards = await readOwn<{ id: string; show_id: string | null; facts: CardFacts; layout: CardLayout; notes: string; created_at: string; updated_at: string }>(
    own, 'journal_cards', 'id, show_id, facts, layout, notes, created_at, updated_at', ['id'])
  return {
    title: 'Journal',
    tables: [{
      key: 'journal_cards', title: 'Cards',
      columns: [{ key: 'card_id', label: 'Card id', id: true }, { key: 'show_id', label: 'Show id', id: true }, { key: 'date', label: 'Date' }, { key: 'show', label: 'Show' }, { key: 'venue', label: 'Venue' }, { key: 'city', label: 'City' },
        { key: 'artists', label: 'Artists' }, { key: 'words', label: 'Words on the card' }, { key: 'notes', label: 'Notes on the back' }, { key: 'made', label: 'Made', kind: 'moment' }, { key: 'changed', label: 'Changed', kind: 'moment' }],
      rows: byDate(cards.map(({ id, show_id, facts, layout, notes, created_at, updated_at }) => ({
        card_id: id, show_id, date: facts.day, show: facts.showName, venue: facts.venue, city: facts.city, artists: facts.artists, words: textOf(layout), notes, made: created_at, changed: updated_at,
      }))),
    }],
  }
}

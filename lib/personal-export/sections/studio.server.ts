import 'server-only'
import { byDate, readOwn, type ReadSection } from '@/lib/personal-export/own.server'
import { actName, daysOf, TIERS, type FestivalDocument } from '@/lib/studio/festival'
import type { StubFacts, TornStub } from '@/lib/studio/stub'

/**
 * What the member made in Studio (FT-0390, FT-0395), also a stub whose show was deleted for good, and whatever the switch and the member's own choice
 * say. A stub's words are those of the day it was torn. The pictures are not in the file: Studio draws and saves them.
 */
export const readStudioSection: ReadSection = async (own) => {
  const rows = await readOwn<{ id: string; kind: 'stub' | 'festival'; show_id: string | null; facts: StubFacts | null; document: unknown; created_at: string; updated_at: string }>(
    own, 'studio_creations', 'id, kind, show_id, facts, document, created_at, updated_at', ['id'])
  const stubs = rows.filter(({ kind }) => kind === 'stub'), festivals = rows.filter(({ kind }) => kind === 'festival')
  return {
    title: 'Studio',
    tables: [
      {
        key: 'ticket_stubs', title: 'Ticket stubs',
        columns: [{ key: 'stub_id', label: 'Stub id', id: true }, { key: 'show_id', label: 'Show id', id: true }, { key: 'date', label: 'Date' }, { key: 'show', label: 'Show' }, { key: 'venue', label: 'Venue' }, { key: 'city', label: 'City' }, { key: 'artists', label: 'Artists' },
          { key: 'number', label: 'Your show number' }, { key: 'visit', label: 'Visit to the venue' }, { key: 'note', label: 'Written on it' }, { key: 'design', label: 'Design' }, { key: 'made', label: 'Made', kind: 'moment' }],
        rows: byDate(stubs.map(({ id, show_id, facts, document, created_at }) => {
          const { showName, day, venue, city, artists, no, visit } = facts!, { note, design } = document as TornStub
          return { stub_id: id, show_id, date: day, show: showName, venue, city, artists, number: no, visit: visit || null, note, design, made: created_at }
        })),
      },
      {
        key: 'dream_festivals', title: 'Dream festivals',
        columns: [{ key: 'festival_id', label: 'Festival id', id: true }, { key: 'name', label: 'Name' }, { key: 'location', label: 'Location' }, { key: 'days', label: 'Days' }, { key: 'lineup', label: 'Lineup' }, { key: 'design', label: 'Poster' }, { key: 'made', label: 'Made', kind: 'moment' }, { key: 'changed', label: 'Changed', kind: 'moment' }],
        rows: festivals.sort((a, b) => a.created_at.localeCompare(b.created_at)).map(({ id, document, created_at, updated_at }) => {
          const { name, location, days, acts, design } = document as FestivalDocument, names = daysOf({ days })
          return { festival_id: id, name, location: location ?? null, days, lineup: acts.map((act) => `${actName(act)} (${[...(act.label ? [act.label.trim()] : []), TIERS[act.tier], ...(days > 1 ? [names[Math.min(act.day, days - 1)]] : [])].join(', ')})`), design, made: created_at, changed: updated_at }
        }),
      },
    ],
  }
}

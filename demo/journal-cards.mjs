// The demo's journal cards (FT-0077): made by the application's own designs, for shows the two demo accounts went to. Synthetic words only.
// The dates on them are not fixed: demo.shift_dates moves the day in `facts`, and in Demo Mode the server sets the printed lines from it
// (lib/journal/server/cards.server.ts). Needs the TypeScript loader, so demo/database.mjs imports this file after registering it.
import { ARTISTS, SEEN, SHOWS, USERS, VENUES, referenceDate, zonedInstant } from './seed.mjs'
import { designOf, startCard } from '../lib/journal/draw/designs.ts'
import { DEMO_JOURNAL_PHOTOS, demoJournalFile } from '../lib/demo/journal-photos.ts'
import { cityCode } from '../lib/passport-codes.ts'
import { stampSpec } from '../lib/passport-stamps.ts'

// [member, show, design, colours, number of photos (the next ones of DEMO_JOURNAL_PHOTOS), words by their place on the card, words on the back]
export const CARDS = [
  ['jordan', 'p01', 'gallery', 1, 1, { words: 'Green light over the whole room.' }, 'She started with the quiet one. Nobody talked for the first three songs, then the whole floor sang the last chorus without her.'],
  ['jordan', 'p03', 'overprint', 0, 1, {}, 'Four hours. My ears are fine, my knees are not.'],
  ['jordan', 'p09', 'contact', 0, 6, {}, 'Got there at two, left at midnight. Next year: sunscreen, and shoes that have been worn before.'],
  ['jordan', 'p13', 'postcard', 1, 2, { words: 'Sun, a cold lemonade and Coral Arcade at four. Wish you were here!' }, ''],
  ['jordan', 'p14', 'glow', 1, 0, { words: 'We walked home when the birds started.' }, ''],
  ['jordan', 'p16', 'setlist', 0, 0, { words: 'front row!' }, ''],
  ['jordan', 'x10', 'scrapbook', 0, 2, { words: 'sand in everything' }, 'Slept in the car. Woke up to somebody testing a kick drum.'],
  ['avery', 'p05', 'story', 0, 1, { words: 'Only a piano and one lamp. She told us how each song began, and laughed when she forgot the second verse of the newest one. I have been to louder nights, and to none that I remember so well.' }, ''],
  ['avery', 'x12', 'label', 1, 1, {}, 'The hall holds two hundred people and everyone took their shoes off.'],
  ['avery', 'x18', 'flyer', 1, 1, {}, ''],
]

export const q = (value) => (value === null ? 'null' : `'${String(value).replaceAll("'", "''")}'`)
const number = (kind, n) => `d330${kind}000-0000-4000-8000-${String(n).padStart(12, '0')}`

export const stampsOf = async (db) => new Map((await db.query('select name, stamp_design from public.venues')).rows.map((venue) => [venue.name, venue.stamp_design]))
/** A show of the seed as a card or a stub of this member prints it, and the SQL that finds its id. */
export function nightOf(member, key, stamps) {
  const [, title, offset, time, venueKey, lineup] = SHOWS.find(([show]) => show === key), [venue, city, , , country, zone] = VENUES[venueKey]
  const seen = SEEN.find(([who, show]) => who === member && show === key)?.[2]
  const facts = {
    showName: title, day: referenceDate(offset), venue, city, code: cityCode(city, country),
    artists: lineup.map(([artist]) => artist).filter((artist) => !seen || seen.includes(artist)).map((artist) => ARTISTS[artist][0]),
    stamp: stampSpec(venue, stamps.get(venue)).design,
  }
  return { facts, offset, startsAt: zonedInstant(referenceDate(offset), time, zone), showId: `(select id from public.shows where title = ${q(title)} and date_time = ${q(zonedInstant(referenceDate(offset), time, zone))})` }
}

/** Writes the cards into the seeded demo database and turns the Journal on in it. */
export async function seedJournalCards(db) {
  const stamps = await stampsOf(db)
  const sql = ["update private.feature_requirements set passed_at = now(), note = 'Demo' where feature = 'journal';", "update private.feature_settings set audience = 'everyone' where feature = 'journal';"]
  let used = 0
  CARDS.forEach(([member, key, design, colors, count, words, notes], index) => {
    const { facts, showId, offset } = nightOf(member, key, stamps)
    const card = number(1, index + 1), photos = Array.from({ length: count }, () => ({ id: number(2, used + 1), file: demoJournalFile(used++) }))
    const { layout } = startCard(facts, design, photos.map(({ id }) => id))
    for (const slot of Object.keys(words)) if (!layout.pieces.some((piece) => piece.slot === slot)) throw new Error(`Demo journal: ${design} has no place for ${slot}`)
    const made = {
      ...layout, colors: designOf(design).palettes[colors],
      pieces: layout.pieces.map((piece) => (piece.kind === 'text' && words[piece.slot] ? { ...piece, runs: [{ ...piece.runs[0], t: words[piece.slot] }] } : piece)),
    }
    const at = `${q(zonedInstant(referenceDate(offset + 1), '12:00'))}::timestamptz`
    sql.push(`insert into public.journal_cards (id, user_id, show_id, facts, layout, notes, last_save, created_at, updated_at)
      values (${q(card)}, ${q(USERS[member])}, ${showId},
        ${q(JSON.stringify(facts))}::jsonb, ${q(JSON.stringify(made))}::jsonb, ${q(notes)}, ${q(number(3, index + 1))}, ${at}, ${at});`)
    for (const { id, file } of photos) sql.push(`insert into public.journal_photos (id, user_id, meant_for, card_id, kind, file, bytes, arrived, created_at)
      values (${q(id)}, ${q(USERS[member])}, ${q(card)}, ${q(card)}, 'photo', ${q(file)}, 380000, true, ${at});`)
  })
  if (used !== DEMO_JOURNAL_PHOTOS.length) throw new Error(`Demo journal: the cards use ${used} of ${DEMO_JOURNAL_PHOTOS.length} photos`)
  await db.exec(sql.join('\n'))
}

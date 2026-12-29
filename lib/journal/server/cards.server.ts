import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { CardFacts, CardLayout } from '@/lib/journal/document'
import { readCardShow, readCardShows, type CardShow } from '@/lib/journal/server/facts.server'
import { followFacts } from '@/lib/journal/draw/designs'
import { photoAddresses } from '@/lib/journal/server/photos.server'
import { readAll } from '@/lib/statistics-read'
import { isDemoMode } from '@/lib/supabase/project-guard'

/*
 * The member's Journal, read and written on their own session (MIG-135): the tables show a member their own rows only, administrators included,
 * and every write is a database function that checks it again. No elevated client is used here.
 */

export type JournalView = 'wall' | 'crate'
export interface CardSummary { id: string; showId: string | null; revision: number; facts: CardFacts; previewUrl: string | null; updatedAt: string }
export interface JournalStorage { usedBytes: number; limitBytes: number; photosAllowed: boolean; reason: 'member' | 'store' | null }
export interface Journal { view: JournalView | null; cards: CardSummary[]; shows: CardShow[]; storage: JournalStorage }

type CardRow = { id: string; show_id: string | null; revision: number; facts: CardFacts; updated_at: string }

/** Every card, the newest night first, with an address for its small picture that opens for an hour. */
export async function readCards(db: SupabaseClient, userId: string): Promise<CardSummary[]> {
  const [rows, previews] = await Promise.all([
    readAll<CardRow>((from, to) => db.from('journal_cards').select('id, show_id, revision, facts, updated_at', { count: 'exact' }).eq('user_id', userId).order('id').range(from, to), (row) => row.id),
    readAll<{ card_id: string; file: string }>((from, to) => db.from('journal_photos').select('card_id, file', { count: 'exact' }).eq('user_id', userId).eq('kind', 'preview').not('card_id', 'is', null).order('card_id').range(from, to), (row) => row.card_id),
  ])
  const addresses = await photoAddresses(db, previews.map(({ file }) => file))
  const pictures = new Map(previews.map(({ card_id, file }) => [card_id, addresses.get(file) ?? null]))
  return rows.map((row) => ({ id: row.id, showId: row.show_id, revision: row.revision, facts: row.facts, previewUrl: pictures.get(row.id) ?? null, updatedAt: row.updated_at }))
    .sort((a, b) => b.facts.day.localeCompare(a.facts.day) || a.id.localeCompare(b.id))
}

/** How many cards the member has, for the line on their Profile. */
export async function countCards(db: SupabaseClient, userId: string): Promise<number> {
  const { count, error } = await db.from('journal_cards').select('id', { count: 'exact', head: true }).eq('user_id', userId)
  if (error || count === null) throw new Error('Could not count the cards', { cause: error })
  return count
}

/** The member's card for one show, for "Your night" on the show page. */
export async function readCardOfShow(db: SupabaseClient, userId: string, showId: string): Promise<CardSummary | null> {
  const { data, error } = await db.from('journal_cards').select('id, show_id, revision, facts, updated_at, photos:journal_photos(kind, file)').eq('user_id', userId).eq('show_id', showId).maybeSingle()
  if (error) throw error
  if (!data) return null
  const row = data as unknown as CardRow & { photos: Array<{ kind: string; file: string }> }
  const preview = row.photos.find(({ kind }) => kind === 'preview')
  return { id: row.id, showId: row.show_id, revision: row.revision, facts: row.facts, updatedAt: row.updated_at, previewUrl: preview ? (await photoAddresses(db, [preview.file])).get(preview.file) ?? null : null }
}

export async function readStorage(db: SupabaseClient): Promise<JournalStorage> {
  const { data, error } = await db.rpc('my_journal_storage')
  if (error || !data) throw new Error('Could not read the storage of the Journal', { cause: error })
  const { used, limit, reason } = data as { used: number; limit: number; reason: JournalStorage['reason'] }
  return { usedBytes: used, limitBytes: limit, photosAllowed: reason === null, reason }
}

export async function readJournal(db: SupabaseClient, userId: string, now: Date): Promise<Journal> {
  const [preference, cards, shows, storage] = await Promise.all([
    db.from('member_preferences').select('journal_view').eq('user_id', userId).maybeSingle(),
    readCards(db, userId), readCardShows(db, userId, now), readStorage(db),
  ])
  const withCard = new Set(cards.map(({ showId }) => showId))
  // A choice that cannot be read shows the wall, as when none was made.
  const view = (preference.data as { journal_view: JournalView | null } | null)?.journal_view ?? null
  return { view, cards, shows: shows.filter(({ showId }) => !withCard.has(showId)), storage }
}

export interface JournalCard {
  id: string; showId: string | null; revision: number; facts: CardFacts
  /** The show as it is now, null when it is gone or in the recycling bin. */
  showFacts: CardFacts | null
  posterUrl: string | null
  layout: CardLayout; notes: string; photos: Array<{ id: string; url: string | null; bytes: number }>; previewUrl: string | null
}

/** One card with everything on it; null for a card that is not this member's or does not exist, which look the same. */
export async function readCard(db: SupabaseClient, userId: string, id: string): Promise<JournalCard | null> {
  const { data, error } = await db.from('journal_cards').select('id, show_id, revision, facts, layout, notes, photos:journal_photos(id, kind, file, bytes)').eq('user_id', userId).eq('id', id).maybeSingle()
  if (error) throw error
  if (!data) return null
  const row = data as unknown as CardRow & { layout: CardLayout; notes: string; photos: Array<{ id: string; kind: string; file: string; bytes: number }> }
  const [addresses, show] = await Promise.all([photoAddresses(db, row.photos.map(({ file }) => file)), row.show_id ? readCardShow(db, userId, row.show_id) : null])
  const preview = row.photos.find(({ kind }) => kind === 'preview')
  return {
    id: row.id, showId: row.show_id, revision: row.revision, facts: row.facts, showFacts: show?.facts ?? null, posterUrl: show?.posterUrl ?? null, notes: row.notes,
    // The dates of the public demo move forward every week, and the lines printed on its cards with them.
    layout: isDemoMode() ? followFacts(row.layout, row.facts) : row.layout,
    photos: row.photos.filter(({ kind }) => kind === 'photo').map((photo) => ({ id: photo.id, url: addresses.get(photo.file) ?? null, bytes: photo.bytes })),
    previewUrl: preview ? addresses.get(preview.file) ?? null : null,
  }
}

export interface SaveInput { saveId: string; cardId: string; showId: string | null; baseRevision: number; layout: CardLayout; notes: string; previewId: string; photoIds: string[] }
export interface SaveResult { saveId: string; cardId: string; revision: number; photoIds: string[] }
type SaveAnswer = { status: string; save?: string; card?: string; revision?: number; photos?: string[] }

const resultOf = (answer: SaveAnswer): SaveResult => ({ saveId: answer.save!, cardId: answer.card!, revision: answer.revision!, photoIds: answer.photos! })

/** Saves a card in one step of the database. What a card says about its show is read here, never taken from the browser. */
export async function saveCard(db: SupabaseClient, userId: string, input: SaveInput): Promise<{ saved: SaveResult } | { refused: SaveAnswer }> {
  const { data: stored, error: unread } = await db.from('journal_cards').select('show_id, facts').eq('user_id', userId).eq('id', input.cardId).maybeSingle()
  if (unread) throw unread
  const existing = stored as Pick<CardRow, 'show_id' | 'facts'> | null
  const showId = existing ? existing.show_id : input.showId
  const facts = (showId ? await readCardShow(db, userId, showId) : null)?.facts ?? existing?.facts
  // A new card for a show nobody can see (any more).
  if (!facts) return { refused: { status: input.baseRevision === 0 ? 'not_attended' : 'not_found' } }
  const { data, error } = await db.rpc('save_journal_card', {
    p_save: input.saveId, p_card: input.cardId, p_show: showId, p_base: input.baseRevision, p_facts: facts, p_layout: input.layout, p_notes: input.notes, p_preview: input.previewId, p_photos: input.photoIds,
  })
  if (error || !data) throw new Error('Could not save the card', { cause: error })
  const answer = data as SaveAnswer
  return answer.status === 'saved' ? { saved: resultOf(answer) } : { refused: answer }
}

/** Whether a save was carried out, for a browser that never got the answer. */
export async function readSave(db: SupabaseClient, userId: string, saveId: string): Promise<SaveResult | null> {
  const { data, error } = await db.from('journal_cards').select('id, revision, photos:journal_photos(id, kind)').eq('user_id', userId).eq('last_save', saveId).maybeSingle()
  if (error) throw error
  if (!data) return null
  const row = data as unknown as { id: string; revision: number; photos: Array<{ id: string; kind: string }> }
  return { saveId, cardId: row.id, revision: row.revision, photoIds: row.photos.filter(({ kind }) => kind === 'photo').map(({ id }) => id).sort() }
}


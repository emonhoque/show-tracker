import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { readBucketList } from '@/lib/bucket-list.server'
import { hasFeature } from '@/lib/feature-access.server'
import { readAttendedFacts } from '@/lib/goals.server'
import { cardFacts } from '@/lib/journal/server/facts.server'
import { readAll } from '@/lib/statistics-read'
import { readFestival, readStub } from '../check'
import type { Creation, KeepRequest, KeptFestival, KeptStub, Studio, StubShow } from '../client'
import { stubShows, wantedArtists } from '../facts'
import type { StubFacts } from '../stub'

/*
 * The member's ticket stubs and dream festivals, read and written on their own session: the table shows a member their own rows only, administrators
 * included, and every write is a database function that checks it again. No elevated client is used here.
 */

type Row = { id: string; kind: 'stub' | 'festival'; show_id: string | null; facts: (StubFacts & { posterUrl: string | null }) | null; document: unknown; revision: number; created_at: string }
const COLUMNS = 'id, kind, show_id, facts, document, revision, created_at'

/** A row as the application draws it. One in a format this version does not know (made by a later one) is null and stays where it is. */
function creationOf({ id, kind, show_id, facts, document, revision, created_at }: Row): Creation | null {
  const kept = { id, revision, createdAt: created_at }
  if (kind === 'festival') { const read = readFestival(document); return read && { ...kept, kind, document: read } }
  const read = readStub(document)
  if (!read || !facts) return null
  const { posterUrl, ...show } = facts
  return { ...kept, kind: 'stub', showId: show_id, facts: show, posterUrl, document: read }
}

async function readCreations(db: SupabaseClient, userId: string): Promise<Pick<Studio, 'stubs' | 'festivals'>> {
  const rows = await readAll<Row>((from, to) => db.from('studio_creations').select(COLUMNS, { count: 'exact' }).eq('user_id', userId).order('id').range(from, to), (row) => row.id)
  const all = rows.flatMap((row) => creationOf(row) ?? [])
  return {
    stubs: all.filter((one): one is KeptStub => one.kind === 'stub').sort((a, b) => b.facts.day.localeCompare(a.facts.day) || b.facts.no - a.facts.no),
    festivals: all.filter((one): one is KeptFestival => one.kind === 'festival').sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
  }
}

const readStubShows = async (db: SupabaseClient, userId: string, now: Date): Promise<StubShow[]> => stubShows(await readAttendedFacts(db, userId, now), cardFacts)

export async function readStudio(db: SupabaseClient, userId: string, now: Date): Promise<Studio> {
  const [shows, creations, wanted] = await Promise.all([
    readStubShows(db, userId, now), readCreations(db, userId),
    // Only suggestions for a lineup: without them, or without the bucket list, everything else is here.
    hasFeature(db, 'bucket_list').then((has) => (has ? readBucketList(db, userId).then(wantedArtists) : [])).catch(() => []),
  ])
  return { shows, ...creations, wanted }
}

/** What deleting needs of each creation, also of one in a format this version cannot draw. */
export interface CreationRef { id: string; kind: 'stub' | 'festival'; revision: number }
export const listCreations = (db: SupabaseClient, userId: string): Promise<CreationRef[]> =>
  readAll<CreationRef>((from, to) => db.from('studio_creations').select('id, kind, revision', { count: 'exact' }).eq('user_id', userId).order('id').range(from, to), (row) => row.id)

/** How many stubs and festivals the member has, for the line on their Profile. */
export async function countCreations(db: SupabaseClient, userId: string): Promise<{ stubs: number; festivals: number }> {
  const [stubs, festivals] = await Promise.all((['stub', 'festival'] as const).map(async (kind) => {
    const { count, error } = await db.from('studio_creations').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('kind', kind)
    if (error || count === null) throw new Error('Could not count the creations', { cause: error })
    return count
  }))
  return { stubs, festivals }
}

const readStubOf = async (db: SupabaseClient, userId: string, column: 'id' | 'show_id', value: string): Promise<KeptStub | null> => {
  const { data, error } = await db.from('studio_creations').select(COLUMNS).eq('user_id', userId).eq('kind', 'stub').eq(column, value).maybeSingle()
  if (error) throw error
  return data ? creationOf(data as unknown as Row) as KeptStub | null : null
}
/** The member's stub for one show, for "Your night" on the show page. */
export const readStubOfShow = (db: SupabaseClient, userId: string, showId: string) => readStubOf(db, userId, 'show_id', showId)

type Answer = { status: 'saved' | 'off' | 'revision' | 'not_found' | 'not_attended' | 'exists' | 'full'; revision?: number; save?: string }
export type Kept = { revision: number; stub?: Pick<KeptStub, 'facts' | 'posterUrl'> }

async function call(db: SupabaseClient, name: string, params: Record<string, unknown>): Promise<Answer> {
  const { data, error } = await db.rpc(name, params)
  if (error || !data) throw new Error('Could not save the creation', { cause: error })
  return data as Answer
}

/**
 * Saves one creation in one step of the database. A stub is torn once: what it says about its show is read here at that moment, never taken from the
 * browser, and goes back with the answer. After that only its note is written, whatever else the request holds.
 */
export async function keepCreation(db: SupabaseClient, userId: string, request: KeepRequest, now: Date): Promise<Kept | { refused: Answer }> {
  const { saveId, id, baseRevision } = request
  if (request.kind === 'festival') {
    const answer = await call(db, 'save_studio_festival', { p_save: saveId, p_festival: id, p_base: baseRevision, p_document: request.document })
    return answer.status === 'saved' ? { revision: answer.revision! } : { refused: answer }
  }
  if (baseRevision > 0) {
    const answer = await call(db, 'note_studio_stub', { p_save: saveId, p_stub: id, p_base: baseRevision, p_note: request.document.note })
    return answer.status === 'saved' ? { revision: answer.revision! } : { refused: answer }
  }
  const show = (await readStubShows(db, userId, now)).find(({ showId }) => showId === request.showId)
  if (!show) {
    // The answer to an earlier try may have got lost, and the show be gone since.
    const { data, error } = await db.from('studio_creations').select('revision, last_save').eq('user_id', userId).eq('id', id).maybeSingle()
    if (error) throw error
    return { refused: data ? { status: 'revision', revision: (data as { revision: number }).revision, save: (data as { last_save: string }).last_save } : { status: 'not_attended' } }
  }
  const answer = await call(db, 'tear_studio_stub', { p_save: saveId, p_stub: id, p_show: show.showId, p_facts: { ...show.facts, posterUrl: show.posterUrl }, p_document: request.document })
  if (answer.status !== 'saved') return { refused: answer }
  // As it is stored: this may be the answer to a save that was carried out earlier.
  const stub = await readStubOf(db, userId, 'id', id)
  return { revision: answer.revision!, ...(stub && { stub: { facts: stub.facts, posterUrl: stub.posterUrl } }) }
}

import 'server-only'
// Demo Mode only (TD-01b). Runs the visitor's Supabase REST requests against the shared synthetic baseline database
// (PGlite, PostgreSQL 17 in WebAssembly, loaded from the snapshot demo/build-snapshot.mjs produced at build time).
//
// Each request is one transaction: replay the visitor's journal (their changes so far, lib/demo/journal.ts), run the
// translated statement with the role and JWT claims PostgREST would set, run what waits for the commit, read the captured row
// changes, ROLL BACK. The baseline never changes, so visitors cannot affect each other, and no visitor state lives in this process: a request may
// reach any function instance. The only per-instance state is the read-only baseline itself.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PostgrestError, Translator, statusForPgError, type SchemaCache } from './postgrest'
import { emptyJournal, mergeChanges, type CapturedChange, type Journal, type JournalEntry } from './journal'

interface CapturedTable { columns: Array<{ name: string; generated: boolean; identity: string; sequence: string | null }>; pk: string[] }
export interface DemoMeta extends SchemaCache {
  format: number
  appVersion: string
  anchorDay: string
  migrationsSha256: string
  snapshotSha256: string
  captured: Record<string, CapturedTable>
}

type PGliteLike = {
  query: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }>
  exec: (sql: string) => Promise<unknown>
  close: () => Promise<void>
}

const BUILD_DIR = join(process.cwd(), 'demo', '.build')
let meta: DemoMeta | null = null
let translator: Translator | null = null

export function demoMeta(): DemoMeta {
  if (!meta) {
    meta = JSON.parse(readFileSync(join(BUILD_DIR, 'schema.json'), 'utf8')) as DemoMeta
    if (meta.format !== 1) throw new Error('Demo snapshot format is not supported by this build')
    translator = new Translator(meta)
  }
  return meta
}

/** Whole days the baseline moves forward today: whole weeks since the snapshot's anchor day (lib/demo seed dates). */
export function currentShiftDays(now = new Date()): number {
  const today = now.toLocaleDateString('sv-SE', { timeZone: 'America/New_York' })
  const weeks = Math.floor((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${demoMeta().anchorDay}T12:00:00Z`)) / (7 * 86400000))
  return Math.max(0, weeks) * 7
}

let instance: { shift: number; db: Promise<PGliteLike> } | null = null
let queue: Promise<unknown> = Promise.resolve()

async function boot(shift: number): Promise<PGliteLike> {
  const began = performance.now()
  const [{ PGlite }, { pgcrypto }, { uuid_ossp }, { unaccent }] = await Promise.all([
    import('@electric-sql/pglite'),
    import('@electric-sql/pglite/contrib/pgcrypto'),
    import('@electric-sql/pglite/contrib/uuid_ossp'),
    import('@electric-sql/pglite/contrib/unaccent'),
  ])
  const snapshot = readFileSync(join(BUILD_DIR, 'snapshot.tgz'))
  const db = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent }, loadDataDir: new Blob([snapshot]) }) as unknown as PGliteLike & { waitReady: Promise<void> }
  await db.waitReady
  if (shift) await db.query('select demo.shift_dates($1)', [shift])
  // The slowest part of a server's first sign-in: demo/sign-in.mjs prints the other parts.
  console.info(`Demo database ready after ${Math.round(performance.now() - began)} ms`)
  return db
}

/** The shared baseline for today's date shift, booted once per function instance (and again only when the week turns). */
function database(): Promise<PGliteLike> {
  const shift = currentShiftDays()
  if (!instance || instance.shift !== shift) {
    const previous = instance
    const db = boot(shift)
    instance = { shift, db }
    db.catch(() => { if (instance?.db === db) instance = null })
    if (previous) void previous.db.then((old) => queue.then(() => old.close())).catch(() => {})
  }
  return instance.db
}

/** Serializes transactions on the single PGlite connection. */
function exclusive<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task)
  queue = run.catch(() => {})
  return run
}

const qi = (name: string) => `"${name.replace(/"/g, '""')}"`
const qt = (table: string) => table.split('.').map(qi).join('.')

/** Replays a journal inside the open transaction, as the database owner with triggers off (their effects are in the journal). */
async function applyJournal(db: PGliteLike, journal: Journal) {
  if (!journal.e.length) return
  const tables = demoMeta().captured
  await db.exec("set local session_replication_role = 'replica'")
  const byTable = new Map<string, JournalEntry[]>()
  for (const entry of journal.e) {
    if (!tables[entry.t]) continue // a table that no longer exists in this release: ignore its entries
    const list = byTable.get(entry.t) ?? []
    list.push(entry)
    byTable.set(entry.t, list)
  }
  const ordered = [...byTable.entries()]
  // deletes, then patches, then full rows
  for (const [table, entries] of ordered) {
    const info = tables[table]
    for (const entry of entries.filter((e) => e.r === null)) {
      // Column by column: a key of several columns (show_ticket_status, or a whole user_badges row) cannot be compared
      // with a row subquery, which PostgreSQL limits to one column.
      const cols = Object.keys(entry.k)
      await db.query(`delete from ${qt(table)} where ctid = (select x.ctid from ${qt(table)} x, json_populate_record(null::${qt(table)}, $1::json) p
        where ${cols.map((c) => `x.${qi(c)} is not distinct from p.${qi(c)}`).join(' and ')} limit 1)`, [JSON.stringify(entry.k)])
    }
    for (const entry of entries.filter((e) => e.r && !e.f)) {
      const writable = Object.keys(entry.r!).filter((c) => info.columns.some((col) => col.name === c && !col.generated))
      if (!writable.length || !info.pk.length) continue
      await db.query(`update ${qt(table)} t set (${writable.map(qi).join(', ')}) = (select ${writable.map((c) => `p.${qi(c)}`).join(', ')} from json_populate_record(null::${qt(table)}, $1::json) p)
        where (${info.pk.map((c) => `t.${qi(c)}`).join(', ')}) = (select ${info.pk.map((c) => `k.${qi(c)}`).join(', ')} from json_populate_record(null::${qt(table)}, $2::json) k)`,
      [JSON.stringify(entry.r), JSON.stringify(entry.k)])
    }
  }
  for (const [table, entries] of ordered) {
    const info = tables[table]
    const rows = entries.filter((e) => e.r && e.f).map((e) => e.r)
    if (!rows.length) continue
    const cols = info.columns.filter((c) => !c.generated).map((c) => c.name)
    const overriding = info.columns.some((c) => c.identity === 'a' && !c.generated) ? ' overriding system value' : ''
    const conflict = info.pk.length
      ? ` on conflict (${info.pk.map(qi).join(', ')}) do update set ${cols.filter((c) => !info.pk.includes(c)).map((c) => `${qi(c)} = excluded.${qi(c)}`).join(', ') || `${qi(info.pk[0])} = excluded.${qi(info.pk[0])}`}`
      : ''
    await db.query(`insert into ${qt(table)} (${cols.map(qi).join(', ')})${overriding} select ${cols.map(qi).join(', ')} from json_populate_recordset(null::${qt(table)}, $1::json)${conflict}`, [JSON.stringify(rows)])
    for (const col of info.columns.filter((c) => c.sequence)) {
      await db.query(`select setval($1::regclass, greatest((select max(${qi(col.name)}) from ${qt(table)}), (select last_value from ${col.sequence!.split('.').map((p) => p.replace(/^"|"$/g, '')).map(qi).join('.')})))`, [col.sequence])
    }
  }
  await db.exec("set local session_replication_role = 'origin'")
}

/**
 * Replays the journal, or none of it when it no longer fits this release (an upgrade changed a table it touches): the
 * visitor then starts again from the baseline instead of every request failing. Returns the journal actually in effect.
 */
async function replay(db: PGliteLike, journal: Journal): Promise<Journal> {
  if (!journal.e.length) return journal
  await db.exec('savepoint demo_replay')
  try {
    await applyJournal(db, journal)
    await db.exec('release savepoint demo_replay')
    return journal
  } catch {
    await db.exec('rollback to savepoint demo_replay')
    await db.exec("set local session_replication_role = 'origin'")
    return emptyJournal()
  }
}

export interface DemoRestRequest {
  method: string
  url: URL
  headers: Headers
  body: unknown
  role: 'anon' | 'authenticated' | 'service_role'
  claims: Record<string, unknown> | null
  journal: Journal
}

export interface DemoRestResult { response: Response; journal: Journal; changed: boolean }

const primaryKeysCache = new Map<string, Record<string, string[]>>()
function journalKeys(): Record<string, string[]> {
  const m = demoMeta()
  let keys = primaryKeysCache.get(m.snapshotSha256)
  if (!keys) {
    keys = {}
    // A table without a primary key is identified by its whole row (public.user_badges).
    for (const [table, info] of Object.entries(m.captured)) keys[table] = info.pk.length ? info.pk : info.columns.map((c) => c.name)
    primaryKeysCache.set(m.snapshotSha256, keys)
  }
  return keys
}

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
  })
}

/** Executes one PostgREST request for a visitor. Never throws for a database or translation error: returns PostgREST's error response. */
export async function executeRest(request: DemoRestRequest): Promise<DemoRestResult> {
  demoMeta()
  const db = await database()
  return exclusive(async () => {
    let statement
    try {
      statement = translator!.translate(request.method, request.url, request.headers, request.body)
    } catch (error) {
      if (error instanceof PostgrestError) return { response: jsonResponse(error.status, error.body()), journal: request.journal, changed: false }
      throw error
    }
    await db.exec('begin')
    try {
      const journalIn = await replay(db, request.journal)
      const claims = request.claims ?? { role: request.role }
      const forwarded: Record<string, string> = {}
      request.headers.forEach((value, key) => { if (key === 'x-audit-actor' || key === 'user-agent') forwarded[key] = value })
      await db.query(`select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true),
        set_config('request.jwt.claim.role', $3, true), set_config('request.headers', $4, true), set_config('request.method', $5, true), set_config('request.path', $6, true)`,
      [JSON.stringify(claims), String(claims.sub ?? ''), request.role, JSON.stringify(forwarded), request.method, request.url.pathname])
      await db.exec(`set local role ${request.role}`)
      let rows: Array<Record<string, unknown>>
      try {
        rows = (await db.query<Record<string, unknown>>(statement.sql, statement.params)).rows
        // What the database leaves for the commit (the closing of an audit entry, a postponed constraint) runs now, with the same role and the
        // same answer when it refuses: this transaction never commits, and what those triggers write belongs to the visitor's changes.
        await db.exec('set constraints all immediate')
      } catch (error) {
        const e = error as { code?: string; message?: string; detail?: string; hint?: string }
        const status = statusForPgError(e.code, request.role !== 'anon')
        return { response: jsonResponse(status, { code: e.code ?? 'PGRST000', message: e.message ?? 'Database error', details: e.detail ?? null, hint: e.hint ?? null }), journal: journalIn, changed: journalIn !== request.journal }
      }
      await db.exec('reset role')
      const captured = (await db.query<{ schema_name: string; table_name: string; op: 'I' | 'U' | 'D'; old_row: Record<string, unknown> | null; new_row: Record<string, unknown> | null }>(
        'select schema_name, table_name, op, old_row, new_row from demo.changes order by seq')).rows
      const changes: CapturedChange[] = captured.map((c) => ({ schema: c.schema_name, table: c.table_name, op: c.op, old: c.old_row, new: c.new_row }))
      const journal = changes.length ? mergeChanges(journalIn, changes, journalKeys()) : journalIn
      return { response: shapeResponse(request, statement, rows), journal, changed: changes.length > 0 || journalIn !== request.journal }
    } finally {
      await db.exec('rollback')
    }
  })
}

function shapeResponse(request: DemoRestRequest, statement: ReturnType<Translator['translate']>, rows: Array<Record<string, unknown>>): Response {
  const shape = statement.shape
  const head = request.method === 'HEAD'
  if (shape.kind === 'void') return new Response(null, { status: 204 })
  if (shape.kind === 'scalar') return jsonResponse(200, rows[0]?.body ?? null)
  if (shape.kind === 'minimal') {
    const total = rows[0]?.total
    return new Response(null, { status: statement.status, headers: total != null ? { 'content-range': `*/${total}` } : {} })
  }
  const body = (rows[0]?.body ?? []) as unknown[]
  const total = rows[0]?.total as number | string | undefined
  const range = body.length ? `0-${body.length - 1}` : '*'
  const headers = { 'content-range': `${range}/${shape.countAll && total != null ? total : '*'}` }
  if (shape.single) {
    if (shape.composite) return jsonResponse(statement.status, body[0] ?? null, headers)
    if (body.length !== 1) {
      return jsonResponse(406, { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned', details: `The result contains ${body.length} rows`, hint: null })
    }
    return head ? new Response(null, { status: statement.status, headers }) : jsonResponse(statement.status, body[0], headers)
  }
  return head ? new Response(null, { status: statement.status, headers }) : jsonResponse(statement.status, body, headers)
}

/** Reads one row as the database owner on the baseline plus a journal (Auth emulation: the visitor's own auth.users row). */
export async function readAuthUser(journal: Journal, userId: string): Promise<Record<string, unknown> | null> {
  const db = await database()
  return exclusive(async () => {
    await db.exec('begin')
    try {
      await replay(db, journal)
      const { rows } = await db.query<Record<string, unknown>>(
        'select id, email, email_confirmed_at, last_sign_in_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data, is_anonymous from auth.users where id = $1', [userId])
      return rows[0] ?? null
    } finally {
      await db.exec('rollback')
    }
  })
}

/** Updates the visitor's auth.users metadata (Auth emulation of updateUser({ data })), returning the new journal. */
export async function updateAuthUserMetadata(journal: Journal, userId: string, data: Record<string, unknown>): Promise<{ journal: Journal; user: Record<string, unknown> | null }> {
  const db = await database()
  return exclusive(async () => {
    await db.exec('begin')
    try {
      const journalIn = await replay(db, journal)
      const { rows } = await db.query<Record<string, unknown>>(
        `update auth.users set raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || $2::jsonb, updated_at = now() where id = $1
         returning id, email, email_confirmed_at, last_sign_in_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data, is_anonymous`, [userId, JSON.stringify(data)])
      const captured = (await db.query<{ schema_name: string; table_name: string; op: 'I' | 'U' | 'D'; old_row: Record<string, unknown> | null; new_row: Record<string, unknown> | null }>(
        'select schema_name, table_name, op, old_row, new_row from demo.changes order by seq')).rows
      const next = mergeChanges(journalIn, captured.map((c) => ({ schema: c.schema_name, table: c.table_name, op: c.op, old: c.old_row, new: c.new_row })), journalKeys())
      return { journal: next, user: rows[0] ?? null }
    } finally {
      await db.exec('rollback')
    }
  })
}

/** Warms the baseline (used by the demo health route); resolves when the database answers. */
export async function warmDemoDatabase(): Promise<{ shift: number; shows: number }> {
  const db = await database()
  return exclusive(async () => {
    const { rows } = await db.query<{ n: number }>('select count(*)::int as n from public.shows')
    return { shift: instance?.shift ?? 0, shows: rows[0].n }
  })
}

/** Closes this instance's baseline database (tests and scripts; a function instance simply ends). */
export async function closeDemoDatabase(): Promise<void> {
  const current = instance
  instance = null
  if (current) await (await current.db).close()
}

/**
 * Build tooling only (demo/award-badges.mjs), never a request: makes a journal permanent in `target`, the database the
 * snapshot is being built from (not this instance's baseline, which stays as it was).
 */
export async function persistJournal(target: PGliteLike, journal: Journal): Promise<void> {
  await target.exec('begin')
  try {
    await applyJournal(target, journal)
    await target.exec('commit')
  } catch (error) {
    await target.exec('rollback')
    throw error
  }
}

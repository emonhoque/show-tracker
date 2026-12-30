import 'server-only'
import { del, list, put } from '@vercel/blob'
import type { SupabaseClient } from '@supabase/supabase-js'
import { afterAnswer } from '@/lib/after-answer'
import { withinStoreLimit } from '@/lib/blob-store.server'
import { storeIdFromToken, TRUSTED_BLOB_STORE_IDS } from '@/lib/blob-store'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { isDemoMode } from '@/lib/supabase/project-guard'

/*
 * What happened to accounts, outside the database (MIG-178): one small file for each suspension, its end, and each planned, stopped or finished deletion. It says
 * a hash of the account's number, the state and dates, and names nobody. It lies in two stores of two providers: the private bucket of the Supabase project, and a
 * private Vercel Blob store used for nothing else. A backup restored later is brought up to date with them. The name of a file holds the time of the record, so a
 * file never changes and an older state can never replace a newer one.
 */

export const ACCOUNT_RECORDS_BUCKET = 'account-records'

export type RecordStore = {
  write(name: string, content: string): Promise<void>
  names(): Promise<string[]>
  remove(names: string[]): Promise<void>
}
/** `second` is null while the second store has not been set up: records then wait, although the first store has them already. */
export type RecordStores = { supabase: RecordStore; second: RecordStore | null }

/** Why records could not be copied or compared, in the words the database keeps. */
export class RecordStoreError extends Error {
  readonly problem: 'not_set_up' | 'copying' | 'comparing'
  constructor(problem: RecordStoreError['problem'], cause?: unknown) {
    super(`The records of accounts: ${problem}`, { cause })
    this.problem = problem
    this.name = 'RecordStoreError'
  }
}

const PAGE = 1000

export function supabaseRecordStore(service: SupabaseClient): RecordStore {
  const bucket = service.storage.from(ACCOUNT_RECORDS_BUCKET)
  return {
    async write(name, content) {
      const { error } = await bucket.upload(name, Buffer.from(content), { contentType: 'application/json', upsert: true })
      if (error) throw error
    },
    async names() {
      const all: string[] = []
      for (;;) {
        const { data, error } = await bucket.list('', { limit: PAGE, offset: all.length, sortBy: { column: 'name', order: 'asc' } })
        if (error) throw error
        all.push(...data.map((file) => file.name))
        if (data.length < PAGE) return all
      }
    },
    async remove(names) {
      const { error } = await bucket.remove(names)
      if (error) throw error
    },
  }
}

/** The second store. Its token is its own variable; the store of the pictures, which is public, is refused. Null: there is none here. */
export function secondRecordStore(token = process.env.ACCOUNT_RECORDS_BLOB_TOKEN): RecordStore | null {
  if (!token) return null
  const storeId = storeIdFromToken(token)
  if (!storeId || TRUSTED_BLOB_STORE_IDS.includes(storeId)) return null
  return {
    async write(name, content) {
      await withinStoreLimit((abortSignal) => put(name, content, { access: 'private', token, abortSignal, contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true }))
    },
    async names() {
      const all: string[] = []
      for (let cursor: string | undefined; ;) {
        const page = await withinStoreLimit((abortSignal) => list({ token, abortSignal, limit: PAGE, cursor }))
        all.push(...page.blobs.map((file) => file.pathname))
        if (!page.hasMore) return all
        if (!page.cursor || page.cursor === cursor) throw new Error('The list of records broke off')
        cursor = page.cursor
      }
    },
    async remove(names) {
      await withinStoreLimit((abortSignal) => del(names, { token, abortSignal }))
    },
  }
}

const storesHere = (service: SupabaseClient): RecordStores => ({ supabase: supabaseRecordStore(service), second: secondRecordStore() })

async function answer<T>(asked: PromiseLike<{ data: unknown; error: unknown }>): Promise<T> {
  const { data, error } = await asked
  if (error) throw error
  return data as T
}

/** Copies what is new to both stores. A record counts as copied only once both have it; one that fails does not hold up the others, and is tried again next time. */
export async function copyAccountRecords(service: SupabaseClient, stores = storesHere(service)): Promise<number> {
  const waiting = await answer<{ name: string; record: unknown }[]>(service.rpc('account_records_to_write', { p_limit: 100 }))
  let copied = 0, failure: unknown
  for (const { name, record } of waiting) {
    const content = JSON.stringify(record)
    const results = await Promise.allSettled([stores.supabase.write(name, content), stores.second?.write(name, content)])
    const failed = results.find((result) => result.status === 'rejected')
    if (failed) { failure = failed.reason; continue }
    if (!stores.second) continue
    await answer(service.rpc('account_record_written', { p_name: name }))
    copied++
  }
  if (failure !== undefined) throw new RecordStoreError('copying', failure)
  if (!stores.second) throw new RecordStoreError('not_set_up')
  return copied
}

type Comparison = { ahead: number; missing: number; strange: number; remove: { supabase: string[]; second: string[] } }

/** Compares both stores with the database, writes again what is missing, and takes older versions away. ahead 0: they agree, and an account may be deleted. */
export async function compareAccountRecords(service: SupabaseClient, stores = storesHere(service)): Promise<Record<string, number> & { ahead: number }> {
  const { supabase: first, second: other } = stores
  if (!other) throw new RecordStoreError('not_set_up')
  const compare = async () => {
    const [supabase, second] = await Promise.all([first.names(), other.names()])
    return answer<Comparison>(service.rpc('compare_account_records', { p_supabase: supabase, p_second: second }))
  }
  try {
    let result = await compare()
    const missing = result.missing
    if (missing) { await copyAccountRecords(service, stores); result = await compare() }
    if (result.missing) throw new Error('A record that was just written is not in the list')
    if (result.remove.supabase.length) await first.remove(result.remove.supabase)
    if (result.remove.second.length) await other.remove(result.remove.second)
    return { ahead: result.ahead, rewritten: missing, strange: result.strange }
  } catch (error) {
    throw error instanceof RecordStoreError ? error : new RecordStoreError('comparing', error)
  }
}

/**
 * The hourly run. True when both stores have everything and, if an account is due, agree with this database. Otherwise nobody is deleted: the database refuses too.
 * The comparison costs one listing of each store, so it is made once a day and before a deletion only.
 */
export async function lookAfterRecords(service: SupabaseClient, counts: Record<string, number>, stores = storesHere(service)): Promise<boolean> {
  try {
    counts.records = await copyAccountRecords(service, stores)
    const next = await answer<{ due: boolean; compare: boolean }>(service.rpc('account_records_next'))
    if (!next.compare) return false
    const compared = await compareAccountRecords(service, stores)
    for (const [name, value] of Object.entries(compared)) counts[`records_${name}`] = value
    return next.due && compared.ahead === 0
  } catch (error) {
    const problem = error instanceof RecordStoreError ? error.problem : 'copying'
    await answer(service.rpc('account_records_failed', { p_problem: problem }))
    // Before the second store exists, and while nobody can be deleted, this is not a failed run.
    if (problem === 'not_set_up') { counts.records_not_set_up = 1; return false }
    throw error
  }
}

/** After a decision about an account: its record leaves the database at once, not with the next hourly run. That run repeats what fails here. */
export function copyAccountRecordsSoon(): void {
  if (isDemoMode() || !secondRecordStore()) return
  afterAnswer('Copying the records of accounts', () => copyAccountRecords(createSupabaseAdminClient()))
}

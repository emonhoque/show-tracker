import 'server-only'
import { del } from '@vercel/blob'
import type { SupabaseClient } from '@supabase/supabase-js'
import { sendAccountEmail } from '@/lib/accounts/send.server'
import { getBlobWriteTarget, isManagedBlobUrl, withinStoreLimit } from '@/lib/blob-store.server'
import { deleteAvatarOf } from '@/lib/profile-photo.server'

/** The private store of the records of deletions (MIG-174). A restored backup is compared with it before it is opened, so that nobody comes back. */
export const ACCOUNT_RECORDS_BUCKET = 'account-records'
/** Each deletion is one transaction over everything of a person, so a run does a few; the next goes on an hour later. */
const DELETIONS = 3

type DeletionRecord = { user_sha256: string; state: string; by_member: boolean; due_at: string | null; noted_at: string }

async function rows<T>(asked: PromiseLike<{ data: unknown; error: unknown }>, what: string): Promise<T> {
  const { data, error } = await asked
  if (error) throw new Error(`Could not ${what}`, { cause: error })
  return data as T
}

/** Copies what changed about planned, stopped and finished deletions out of the database. Nothing is deleted before its plan is there. */
async function copyRecords(service: SupabaseClient): Promise<number> {
  const waiting = await rows<DeletionRecord[]>(service.rpc('deletion_records_to_write', { p_limit: 100 }), 'read the records of deletions')
  for (const record of waiting) {
    const file = Buffer.from(JSON.stringify(record))
    await rows(service.storage.from(ACCOUNT_RECORDS_BUCKET).upload(`${record.user_sha256}.json`, file, { contentType: 'application/json', upsert: true }), 'copy a record of a deletion')
    await rows(service.rpc('deletion_record_written', { p_user_sha256: record.user_sha256, p_noted_at: record.noted_at }), 'note a copied record')
  }
  return waiting.length
}

/** Pictures no record uses: profile pictures of deleted accounts, and merchandise pictures once their clean-up is turned on. The database says which. */
async function deletePictures(service: SupabaseClient): Promise<number> {
  const unused = await rows<{ url: string; kind: 'avatar' | 'merch'; user_sha256: string | null }[]>(service.rpc('take_unused_pictures', { p_limit: 50 }), 'read the unused pictures')
  const gone: string[] = []
  for (const { url, kind, user_sha256 } of unused) {
    if (kind === 'avatar') { if (await deleteAvatarOf(url, user_sha256 ?? '')) gone.push(url); continue }
    // A picture that stands on another host is not ours to delete: it only leaves the list.
    if (!isManagedBlobUrl(url) || !URL.parse(url)!.pathname.startsWith('/merch/')) { gone.push(url); continue }
    try {
      const { token } = getBlobWriteTarget()
      await withinStoreLimit((abortSignal) => del(url, { token, abortSignal }))
      gone.push(url)
    } catch { console.error('An unused picture could not be deleted') }
  }
  if (gone.length) await rows(service.rpc('finish_unused_pictures', { p_urls: gone }), 'note the deleted pictures')
  return gone.length
}

/**
 * Accounts that are leaving, once an hour. The database decides everything: whose day has come, that an appeal is open, that a member kept the
 * account in the last second. While deletion is turned off it deletes nobody. The counts name nobody. One step that fails doesn't keep the later ones from
 * running; only without the records nothing is deleted.
 */
export async function lookAfterAccounts(service: SupabaseClient): Promise<Record<string, number>> {
  const counts: Record<string, number> = {}, failures: unknown[] = []
  const step = async (work: () => Promise<void>) => { try { await work() } catch (error) { failures.push(error) } }
  await step(async () => { await remind(service, counts) })
  await step(async () => { await deleteDue(service, counts) })
  await step(async () => { counts.pictures = await deletePictures(service) })
  await step(async () => { counts.unfinished = await rows<number>(service.rpc('clear_unfinished_connections'), 'take away unfinished connections') })
  if (failures.length) throw failures.length === 1 ? failures[0] : new AggregateError(failures, 'Several steps for accounts that are leaving failed')
  return counts
}

async function remind(service: SupabaseClient, counts: Record<string, number>): Promise<void> {
  const reminders = await rows<{ id: string; email: string; name: string | null; due_at: string; by_member: boolean }[]>(service.rpc('claim_account_reminders'), 'read whom to remind')
  for (const { id, email, name, due_at, by_member } of reminders) {
    if (!(await sendAccountEmail({ email, name }, { kind: 'reminder', due: due_at, byMember: by_member }))) await rows(service.rpc('account_reminder_failed', { p_id: id }), 'note a reminder that did not go out')
  }
  counts.reminders = reminders.length
}

async function deleteDue(service: SupabaseClient, counts: Record<string, number>): Promise<void> {
  counts.records = await copyRecords(service)
  let deleted = 0
  counts.failed = 0
  while (deleted < DELETIONS) {
    const done = await rows<{ status: string; failed?: number; email?: string; name?: string | null }>(service.rpc('delete_due_account'), 'delete an account')
    counts.failed += done.failed ?? 0
    if (done.status !== 'deleted') break
    deleted++
    if (done.email) await sendAccountEmail({ email: done.email, name: done.name ?? null }, { kind: 'deleted' })
  }
  counts.deleted = deleted
  if (deleted) counts.records += await copyRecords(service)
}

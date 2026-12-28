import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { fileName, JOURNAL_BUCKET } from '@/lib/journal/server/photos.server'

const PORTION = 100
const PORTIONS = 5

/**
 * Deletes the files that belong to no photo any more (MIG-135). The database says which, a day after their photo went, and each to one run only. They
 * are deleted through the Storage service, never with SQL, and a file that is still there afterwards stays on the list. It uses the server's full key,
 * because nobody is signed in; it reads no picture and no card, and learns random file names only.
 */
export async function tidyJournalFiles(service: SupabaseClient): Promise<{ deleted: number }> {
  const deleted: string[] = []
  let failure: unknown = null, failed = 0
  for (let portion = 0; portion < PORTIONS && !failure; portion++) {
    const { data, error } = await service.rpc('take_journal_files_to_delete', { p_limit: PORTION })
    if (error) throw new Error('Could not read the files to delete', { cause: error })
    const files = (data ?? []) as string[]
    if (!files.length) break
    const removed = await service.storage.from(JOURNAL_BUCKET).remove(files.map(fileName))
    if (removed.error) { failure = removed.error; failed = files.length } else deleted.push(...files)
    if (files.length < PORTION) break
  }
  const { error } = await service.rpc('finish_journal_tidying', { p_deleted: deleted, p_failures: failed })
  if (error) throw new Error('Could not record the tidying', { cause: error })
  if (failure) throw new Error('Could not delete the files', { cause: failure })
  return { deleted: deleted.length }
}

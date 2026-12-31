import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { demoJournalPhoto } from '@/lib/demo/journal-photos'
import { matchesImageSignature, readImageInfo } from '@/lib/image-file'
import { MAX_IMAGE_PIXELS, MAX_IMAGE_SIDE } from '@/lib/image-limits'
import { withoutCameraData } from '@/lib/image-metadata'
import { readChunks } from '@/lib/statistics-read'
import { isDemoMode } from '@/lib/supabase/project-guard'

/*
 * The Journal's pictures in the private store (MIG-136), always on the member's own session: the store's rules let a member add a file only where a
 * photo of theirs waits for it, and read only their own. The server's full key is used in one other place, for deleting files (tidying.server.ts).
 */

export const JOURNAL_BUCKET = 'journal'
/** The limit of one file, the same as the bucket's. */
export const JOURNAL_FILE_BYTES = 1024 * 1024
/** How long the address of a picture opens it. */
export const ADDRESS_SECONDS = 60 * 60

/** A file's name is a random number and nothing else. */
export const fileName = (file: string) => `${file}.jpg`

/** Addresses for these files of the caller, by file. A file that is missing in the store has none, and the others are not affected. */
export async function photoAddresses(db: SupabaseClient, files: readonly string[], seconds = ADDRESS_SECONDS): Promise<Map<string, string>> {
  // The public demo has no store: its cards show its own artwork.
  if (isDemoMode()) return new Map(files.flatMap((file) => { const path = demoJournalPhoto(file); return path ? [[file, path] as const] : [] }))
  const signed = await readChunks([...files], async (chunk) => {
    const { data, error } = await db.storage.from(JOURNAL_BUCKET).createSignedUrls(chunk.map(fileName), seconds)
    if (error) throw error
    return chunk.flatMap((file, at) => (data[at]?.signedUrl && !data[at].error ? [[file, data[at].signedUrl] as const] : []))
  })
  return new Map(signed.flat())
}

/** The bytes to keep, or why these are refused: a JPEG of at most 1 MB, without the camera's place, time and device. */
export function checkedPhoto(bytes: Uint8Array, type: string): { bytes: Uint8Array<ArrayBuffer> } | { code: 'too_large' | 'not_a_jpeg' } {
  if (bytes.length > JOURNAL_FILE_BYTES) return { code: 'too_large' }
  const info = type === 'image/jpeg' && matchesImageSignature(bytes.subarray(0, 16), type) ? readImageInfo(bytes) : null
  if (info?.type !== 'image/jpeg' || !info.width || !info.height || Math.max(info.width, info.height) > MAX_IMAGE_SIDE || info.width * info.height > MAX_IMAGE_PIXELS) return { code: 'not_a_jpeg' }
  const clean = withoutCameraData(bytes, type)
  return clean ? { bytes: clean } : { code: 'not_a_jpeg' }
}

export type SendRefusal = 'off' | 'conflict' | 'too_large' | 'member_full' | 'store_full' | 'too_many_waiting'

/** Reserves a place, sends the file and has the database confirm it. Sent again with the same number, it goes on where it stopped. */
export async function sendPhoto(db: SupabaseClient, photo: { id: string; cardId: string; kind: 'photo' | 'preview'; bytes: Uint8Array<ArrayBuffer> }): Promise<{ bytes: number } | { code: SendRefusal }> {
  const { data: place, error } = await db.rpc('reserve_journal_photo', { p_photo: photo.id, p_card: photo.cardId, p_kind: photo.kind, p_bytes: photo.bytes.length })
  if (error || !place) throw new Error('Could not reserve a place', { cause: error })
  const { status, file, arrived, bytes } = place as { status: 'ok' | SendRefusal; file: string; arrived: boolean; bytes: number }
  if (status !== 'ok') return { code: status }
  if (arrived) return { bytes }
  const sent = await db.storage.from(JOURNAL_BUCKET).upload(fileName(file), photo.bytes, { contentType: 'image/jpeg', upsert: false, cacheControl: `${ADDRESS_SECONDS}, private` })
  // A file that is already there came with an attempt whose answer got lost: the database looks for itself.
  const { data: kept, error: unconfirmed } = await db.rpc('confirm_journal_photo', { p_photo: photo.id })
  if (unconfirmed || !kept) throw new Error('Could not confirm the photo', { cause: unconfirmed })
  if ((kept as { status: string }).status === 'ok') return { bytes: (kept as { bytes: number }).bytes }
  throw new Error('The photo did not arrive', { cause: sent.error })
}

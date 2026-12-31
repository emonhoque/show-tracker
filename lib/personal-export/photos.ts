import { downloadFile } from '@/lib/download'

// The photos on a member's Journal cards as ZIP files, put together in the browser from addresses the server made for this one download. For a member
// whose account is scheduled to be deleted, to whom the Journal itself does not open any more; everybody else has "Download pictures" there.

/** One photo: where it goes in the file, and where its bytes are for a few minutes. */
export interface ExportPhoto { path: string; url: string; bytes: number }
export interface ExportPhotos { photos: ExportPhoto[]; missing: number }

/** A phone holds a file of this size in its memory; more photos become more files. */
export const PHOTO_FILE_BYTES = 80 * 1024 * 1024
const AT_ONCE = 6

export function photoFiles(photos: readonly ExportPhoto[], limit = PHOTO_FILE_BYTES): ExportPhoto[][] {
  const files: ExportPhoto[][] = []
  let size = 0
  for (const photo of photos) {
    if (!files.length || size + photo.bytes > limit) { files.push([]); size = 0 }
    files.at(-1)!.push(photo)
    size += photo.bytes
  }
  return files
}

export async function savePhotoFile(photos: readonly ExportPhoto[], name: string): Promise<void> {
  const files: { path: string; bytes: Uint8Array }[] = []
  for (let at = 0; at < photos.length; at += AT_ONCE) {
    files.push(...await Promise.all(photos.slice(at, at + AT_ONCE).map(async ({ path, url }) => {
      const response = await fetch(url, { credentials: 'omit' })
      if (!response.ok) throw new Error('A photo could not be loaded.')
      return { path, bytes: new Uint8Array(await response.arrayBuffer()) }
    })))
  }
  // Only now: the module brings the importer's schemas along, which no page of Settings needs.
  const { createStoredZip } = await import('@/lib/show-import/zip')
  downloadFile(new Blob([createStoredZip(files) as Uint8Array<ArrayBuffer>], { type: 'application/zip' }), name)
}

import 'server-only'
import { createHash, randomUUID } from 'node:crypto'
import { del, put } from '@vercel/blob'
import sharp from 'sharp'
import { BlobTargetError, getBlobWriteTarget, isManagedBlobUrl, uploadLandedInTarget, withinStoreLimit } from '@/lib/blob-store.server'
import { matchesImageSignature } from '@/lib/image-file'
import { maxAvatarBytes, type AvatarMimeType } from '@/lib/profile-avatar'

const maxInputPixels = 20_000_000
const maxAvatarDimension = 384
const formats = { 'image/jpeg': 'jpeg', 'image/png': 'png', 'image/webp': 'webp' } as const

export async function readLimitedBody(request: Request, maxBytes = maxAvatarBytes) {
  const reader = request.body?.getReader()
  if (!reader) return null

  const chunks: Uint8Array[] = []
  let length = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return Buffer.concat(chunks, length)
      length += value.byteLength
      if (length > maxBytes) {
        await reader.cancel()
        return null
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
}

const hashOf = (userId: string) => createHash('sha256').update(userId).digest('hex')
const avatarPrefix = (userId: string) => 'avatars/' + hashOf(userId) + '/'

// Only a trusted-store object under this member's own hashed prefix, named as a
// server-generated UUID .webp, is ever deleted. A photo anywhere else (another
// host, another member's prefix, a poster or merchandise object) is left alone:
// replacing or removing it just stops referencing it.
function ownedBlob(url: string | null, userHash: string): url is string {
  if (!isManagedBlobUrl(url)) return false
  const parsed = URL.parse(url)
  if (!parsed || parsed.href !== parsed.origin + parsed.pathname) return false

  const prefix = `/avatars/${userHash}/`
  return parsed.pathname.startsWith(prefix) &&
    /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.webp$/.test(parsed.pathname.slice(prefix.length))
}

/** Deletes the file only when it is provably this member's own avatar. False when a file should have been deleted and was not (never throws). */
export const deleteOwnedBlob = (url: string | null, userId: string): Promise<boolean> => deleteAvatarOf(url, hashOf(userId))

/** The same for an account that no longer exists, of which only the hash of its number is left (MIG-174). */
export async function deleteAvatarOf(url: string | null, userHash: string): Promise<boolean> {
  if (!ownedBlob(url, userHash)) return true
  try {
    // The guard refuses a token for any other store. Passing the full URL lets
    // Vercel enforce the store boundary as well.
    const { credentials } = getBlobWriteTarget()
    await withinStoreLimit((abortSignal) => del(url, { ...credentials, abortSignal }))
    return true
  } catch {
    console.error('Could not clean up a profile avatar blob')
    return false
  }
}

export class ProfilePhotoError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

export async function uploadProfilePhoto(bytes: Buffer, type: AvatarMimeType, userId: string) {
  let image: Buffer
  try {
    const format = formats[type]
    if (!matchesImageSignature(bytes, type)) throw new Error('Invalid image signature')
    const input = sharp(bytes, { limitInputPixels: maxInputPixels, failOn: 'warning' })
    const metadata = await input.metadata()
    if (metadata.format !== format || (metadata.pages ?? 1) > 1) throw new Error('Invalid avatar format')
    image = await input.autoOrient()
      .resize(maxAvatarDimension, maxAvatarDimension, { fit: 'cover' })
      .webp({ quality: 85 })
      .toBuffer()
  } catch {
    throw new ProfilePhotoError('Choose a valid, still JPEG, PNG, or WebP image up to 20 megapixels.', 400)
  }

  let target: ReturnType<typeof getBlobWriteTarget>
  try {
    target = getBlobWriteTarget()
  } catch (error) {
    if (error instanceof BlobTargetError) console.error('Profile photo upload refused: ' + error.message)
    throw new ProfilePhotoError('Profile photo uploads are unavailable right now.', 503)
  }

  try {
    const blob = await withinStoreLimit((abortSignal) => put(avatarPrefix(userId) + randomUUID() + '.webp', image, {
      access: 'public',
      contentType: 'image/webp',
      allowOverwrite: false, // the name is a fresh UUID, and an existing object is never replaced
      ...target.credentials,
      abortSignal,
    }))
    if (!uploadLandedInTarget(blob.url, target.host)) {
      console.error('Profile photo upload returned an unexpected store host')
      throw new Error('Unexpected store')
    }
    return blob.url
  } catch {
    throw new ProfilePhotoError('Could not upload your profile photo. Try again.', 503)
  }
}

import 'server-only'
import { createHash, randomUUID } from 'node:crypto'
import { del, put } from '@vercel/blob'
import sharp from 'sharp'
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

function matchesImageType(bytes: Buffer, format: 'jpeg' | 'png' | 'webp') {
  switch (format) {
    case 'jpeg':
      return bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))
    case 'png':
      return bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    case 'webp':
      return bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP'
  }
}

function avatarPrefix(userId: string) {
  return 'avatars/' + createHash('sha256').update(userId).digest('hex') + '/'
}

function ownedBlob(url: string | null, userId: string): url is string {
  if (!url) return false
  const parsed = URL.parse(url)
  if (!parsed || parsed.protocol !== 'https:' || parsed.href !== parsed.origin + parsed.pathname ||
      !/^[a-z0-9-]+\.public\.blob\.vercel-storage\.com$/.test(parsed.host)) return false

  const prefix = '/' + avatarPrefix(userId)
  return parsed.pathname.startsWith(prefix) &&
    /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.webp$/.test(parsed.pathname.slice(prefix.length))
}

export async function deleteOwnedBlob(url: string | null, userId: string) {
  if (!ownedBlob(url, userId)) return
  try {
    // Passing the full URL lets Vercel enforce the store boundary as well.
    await del(url, { token: process.env.BLOB_READ_WRITE_TOKEN })
  } catch {
    console.error('Could not clean up a profile avatar blob')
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
    if (!matchesImageType(bytes, format)) throw new Error('Invalid image signature')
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

  try {
    const blob = await put(avatarPrefix(userId) + randomUUID() + '.webp', image, {
      access: 'public',
      contentType: 'image/webp',
      token: process.env.BLOB_READ_WRITE_TOKEN,
    })
    return blob.url
  } catch {
    throw new ProfilePhotoError('Could not upload your profile photo. Try again.', 503)
  }
}

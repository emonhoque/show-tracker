import 'server-only'
import { createHash } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { head, put } from '@vercel/blob'
import { BlobTargetError, getBlobWriteTarget, uploadLandedInTarget, withinStoreLimit } from '@/lib/blob-store.server'
import { newUploadPath, repeatedUploadPath, type UploadKind } from '@/lib/blob-paths'
import { createRequest } from '@/lib/create-once.server'
import { matchesImageSignature } from '@/lib/image-file'
import { allowedUploadTypes, imageExtensionFor } from '@/lib/image-upload'
import { withoutCameraData } from '@/lib/image-metadata'
import { MAX_UPLOAD_IMAGE_BYTES, MAX_UPLOAD_REQUEST_BYTES, UPLOAD_SERVER_MESSAGES as messages } from '@/lib/image-limits'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { demoRestriction } from '@/lib/demo/restrictions'
import { signInNotChecked } from '@/lib/auth/refusal'
import { placeForUpload } from '@/lib/usage-limits.server'

// The poster and merchandise upload routes share this handler (Bundle 7B). The browser prepares the image first
// (lib/image-upload-client.ts) so the request fits the hosting platform's body limit; nothing here trusts that:
// signed-in only, fail-closed Blob target, size, declared type and leading bytes are all checked again, and the object
// is created under a new unique name with allowOverwrite: false. A merchandise picture carries a key of its own
// (lib/create-once.ts): the same request sent again, or twice at once, gets the same name and so stays one file.

const failure: Record<UploadKind, string> = { poster: 'Could not upload poster', merch: 'Could not upload image' }

export async function handleImageUpload(request: NextRequest, kind: UploadKind): Promise<NextResponse> {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) {
      return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const restricted = demoRestriction('upload') // Demo Mode (TD-01b): no uploads
    if (restricted) return restricted

    // Fail closed: the token must belong to the trusted store, so stored URLs always pass the read allow-list.
    let target: ReturnType<typeof getBlobWriteTarget>
    try {
      target = getBlobWriteTarget()
    } catch (error) {
      if (error instanceof BlobTargetError) console.error('Upload refused: ' + error.message)
      return NextResponse.json({ error: messages.unavailable }, { status: 503 })
    }

    // Refuse an oversized request before reading it. The hosting platform normally answers first with its own 413.
    const declared = Number(request.headers.get('content-length'))
    if (Number.isFinite(declared) && declared > MAX_UPLOAD_REQUEST_BYTES) {
      return NextResponse.json({ error: messages.tooLarge }, { status: 413 })
    }

    let formData: FormData
    try {
      formData = await request.formData()
    } catch (error) {
      // Empty or cut off on the way, whatever the image's size: never "too large" (iOS sent empty bodies, WebKit bug 319985).
      console.warn('Upload body could not be read', { kind, contentLength: request.headers.get('content-length'), reason: error instanceof Error ? error.name : 'unknown' })
      return NextResponse.json({ error: messages.notReceived }, { status: 400 })
    }
    const file = formData.get('file') as File | null
    if (!file || typeof file === 'string') {
      return NextResponse.json({ error: messages.noFile }, { status: 400 })
    }

    if (!allowedUploadTypes.includes(file.type)) {
      return NextResponse.json({ error: messages.invalidType }, { status: 400 })
    }

    // The processed-image limit (not the 20 MB original limit, which only the browser can apply before preparing the image).
    if (file.size > MAX_UPLOAD_IMAGE_BYTES) {
      return NextResponse.json({ error: messages.tooLarge }, { status: 413 })
    }

    // The declared type is not enough: the leading bytes must match it
    if (!matchesImageSignature(new Uint8Array(await file.slice(0, 16).arrayBuffer()), file.type)) {
      return NextResponse.json({ error: messages.notAnImage }, { status: 400 })
    }

    // The stored file is public: it goes without the camera's data (place, time, device), the orientation kept (DR-505).
    const picture = withoutCameraData(new Uint8Array(await file.arrayBuffer()), file.type)
    if (!picture) return NextResponse.json({ error: messages.notAnImage }, { status: 400 })

    // Counted for the member before anything is stored (MIG-182). While the limits only observe, every upload goes on, counted or not.
    const place = await placeForUpload(supabase)
    if (!place.go) {
      return 'wait' in place
        ? NextResponse.json({ error: messages.tooMany }, { status: 429, headers: { 'Retry-After': String(place.wait) } })
        : NextResponse.json({ error: messages.notCounted }, { status: 503, headers: { 'Retry-After': '30' } })
    }

    // Unique name under the upload's UTC year and month (lib/blob-paths.ts); extension from the validated type
    const extension = imageExtensionFor(file.type)!
    const again = kind === 'merch' ? createRequest(request, user.id) : null
    // The member, the key and the picture make the name: nobody else can reach it, and what is there already is the same picture.
    const filename = again
      ? repeatedUploadPath(kind, extension, createHash('sha256').update(`${again.user}:${again.key}:`).update(picture).digest('hex').slice(0, 40))
      : newUploadPath(kind, extension)

    const blob = await withinStoreLimit((abortSignal) => put(filename, new File([picture], file.name, { type: file.type }), {
      access: 'public',
      allowOverwrite: false, // never replace an existing object
      token: target.token,
      abortSignal,
    })).catch(async (error) => {
      // The same request may have stored it already: then that file is the answer. Any other failure stays one.
      const stored = again ? await withinStoreLimit((abortSignal) => head(filename, { token: target.token, abortSignal }), 5_000).catch(() => null) : null
      if (!stored) throw error
      return stored
    })

    if (!uploadLandedInTarget(blob.url, target.host)) {
      console.error('Upload returned an unexpected store host')
      return NextResponse.json({ error: failure[kind] }, { status: 502 })
    }

    return NextResponse.json({ url: blob.url, filename })
  } catch (error) {
    console.error(kind === 'poster' ? 'Error uploading poster:' : 'Error uploading merch image:', error)
    return NextResponse.json({ error: failure[kind] }, { status: 500 })
  }
}

import 'server-only'
import { NextRequest, NextResponse } from 'next/server'
import { put } from '@vercel/blob'
import { BlobTargetError, getBlobWriteTarget, uploadLandedInTarget, withinStoreLimit } from '@/lib/blob-store.server'
import { newUploadPath, type UploadKind } from '@/lib/blob-paths'
import { matchesImageSignature } from '@/lib/image-file'
import { allowedUploadTypes, imageExtensionFor } from '@/lib/image-upload'
import { withoutCameraData } from '@/lib/image-metadata'
import { MAX_UPLOAD_IMAGE_BYTES, MAX_UPLOAD_REQUEST_BYTES, UPLOAD_SERVER_MESSAGES as messages } from '@/lib/image-limits'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { demoRestriction } from '@/lib/demo/restrictions'
import { signInNotChecked } from '@/lib/auth/refusal'

// The poster and merchandise upload routes share this handler (Bundle 7B). The browser prepares the image first
// (lib/image-upload-client.ts) so the request fits the hosting platform's body limit; nothing here trusts that:
// signed-in only, fail-closed Blob target, size, declared type and leading bytes are all checked again, and the object
// is created under a new unique name with allowOverwrite: false.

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

    // Counted for the member before anything is stored (MIG-163, provisional). While the limits only observe, the answer is always 0. An upload that
    // could not be counted goes on: counting is never a reason to lose somebody's picture.
    const { data: wait, error: notCounted } = await supabase.rpc('begin_upload')
    if (notCounted) console.error('Upload not counted', { kind, code: notCounted.code })
    else if (typeof wait === 'number' && wait > 0) {
      return NextResponse.json({ error: messages.tooMany }, { status: 429, headers: { 'Retry-After': String(wait) } })
    }

    // Unique name under the upload's UTC year and month (lib/blob-paths.ts); extension from the validated type
    const filename = newUploadPath(kind, imageExtensionFor(file.type)!)

    const blob = await withinStoreLimit((abortSignal) => put(filename, new File([picture], file.name, { type: file.type }), {
      access: 'public',
      allowOverwrite: false, // never replace an existing object
      token: target.token,
      abortSignal,
    }))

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

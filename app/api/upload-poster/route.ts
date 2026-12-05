import { NextRequest, NextResponse } from 'next/server'
import { put } from '@vercel/blob'
import { BlobTargetError, getBlobWriteTarget, uploadLandedInTarget } from '@/lib/blob-store.server'
import { allowedUploadTypes, imageExtensionFor, matchesImageSignature } from '@/lib/image-upload'
import { getAuthenticatedUser } from '@/lib/supabase/server'

export async function POST(request: NextRequest) {
  try {
    const { user } = await getAuthenticatedUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Fail closed: the token must belong to the trusted store, so stored URLs always pass the read allow-list.
    let target: ReturnType<typeof getBlobWriteTarget>
    try {
      target = getBlobWriteTarget()
    } catch (error) {
      if (error instanceof BlobTargetError) console.error('Upload refused: ' + error.message)
      return NextResponse.json({ error: 'Uploads are unavailable right now' }, { status: 503 })
    }

    // The proxy cuts bodies off at 10MB, so an oversized or malformed upload fails to parse
    let formData: FormData
    try {
      formData = await request.formData()
    } catch {
      return NextResponse.json({
        error: 'The upload is too large (10MB maximum) or could not be read.'
      }, { status: 413 })
    }
    const file = formData.get('file') as File

    if (!file) {
      return NextResponse.json({ error: 'No file provided' }, { status: 400 })
    }

    // Validate file type
    if (!allowedUploadTypes.includes(file.type)) {
      return NextResponse.json({ 
        error: 'Invalid file type. Only JPEG, PNG, and WebP images are allowed.' 
      }, { status: 400 })
    }

    // Validate file size (max 10MB)
    const maxSize = 10 * 1024 * 1024 // 10MB
    if (file.size > maxSize) {
      return NextResponse.json({ 
        error: 'File too large. Maximum size is 10MB.' 
      }, { status: 400 })
    }

    // The declared type is not enough: the leading bytes must match it
    if (!matchesImageSignature(new Uint8Array(await file.slice(0, 16).arrayBuffer()), file.type)) {
      return NextResponse.json({
        error: 'The file contents do not match an allowed image type.'
      }, { status: 400 })
    }

    // Unique name from the timestamp and a random part, extension from the validated type
    const timestamp = Date.now()
    const fileExtension = imageExtensionFor(file.type)
    const filename = `posters/${timestamp}-${Math.random().toString(36).substring(2)}.${fileExtension}`

    // Upload to Vercel Blob
    const blob = await put(filename, file, {
      access: 'public',
      allowOverwrite: false, // never replace an existing object
      token: target.token,
    })

    if (!uploadLandedInTarget(blob.url, target.host)) {
      console.error('Upload returned an unexpected store host')
      return NextResponse.json({ error: 'Failed to upload poster' }, { status: 502 })
    }

    return NextResponse.json({ 
      url: blob.url,
      filename: filename 
    })

  } catch (error) {
    console.error('Error uploading poster:', error)
    return NextResponse.json({ 
      error: 'Failed to upload poster' 
    }, { status: 500 })
  }
}

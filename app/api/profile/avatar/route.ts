import { NextResponse } from 'next/server'
import { z } from 'zod'
import { avatarMimeTypes, maxAvatarBytes } from '@/lib/profile-avatar'
import { deleteOwnedBlob, ProfilePhotoError, readLimitedBody, uploadProfilePhoto } from '@/lib/profile-photo.server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { demoRestriction } from '@/lib/demo/restrictions'
import { signInNotChecked } from '@/lib/auth/refusal'

export const runtime = 'nodejs'

const avatarContentType = z.enum(avatarMimeTypes)
type SessionClient = Awaited<ReturnType<typeof getAuthenticatedUser>>['supabase']

function avatarError(error: string, status: number) {
  return NextResponse.json({ error }, { status })
}

async function readProfileAvatar(supabase: SessionClient, userId: string) {
  return supabase.from('profiles').select('avatar_url').eq('id', userId).maybeSingle()
}

async function replaceAvatar(supabase: SessionClient, userId: string, previous: string | null, next: string | null) {
  if (previous === next) return NextResponse.json({ avatar_url: next })

  const update = supabase.from('profiles').update({ avatar_url: next }).eq('id', userId)
  const result = await (previous === null ? update.is('avatar_url', null) : update.eq('avatar_url', previous))
    .select('avatar_url').maybeSingle()

  if (result.error) {
    // A lost response may follow a committed write. Never delete a possibly linked upload.
    const profile = await readProfileAvatar(supabase, userId)
    if (profile.data && profile.data.avatar_url === next) {
      await deleteOwnedBlob(previous, userId)
      return NextResponse.json(profile.data)
    }
    if (result.status >= 400 && result.status < 500) await deleteOwnedBlob(next, userId)
    return avatarError('Could not save your profile photo. Try again.', 503)
  }
  if (!result.data) {
    await deleteOwnedBlob(next, userId)
    return avatarError('Your profile photo changed in another session. Refresh and try again.', 409)
  }

  await deleteOwnedBlob(previous, userId)
  return NextResponse.json(result.data)
}

export async function PUT(request: Request) {
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) return signInNotChecked(supabase) ?? avatarError('Unauthorized', 401)
  const restricted = demoRestriction('upload') // Demo Mode (TD-01b): no uploads
  if (restricted) return restricted

  const type = avatarContentType.safeParse(request.headers.get('content-type'))
  if (!type.success) return avatarError('Choose a JPEG, PNG, or WebP image.', 415)
  if (Number(request.headers.get('content-length')) > maxAvatarBytes) {
    return avatarError('Choose an image that is 4 MB or smaller.', 413)
  }

  const profile = await readProfileAvatar(supabase, user.id)
  if (profile.error) return avatarError('Could not load your profile.', 503)
  if (!profile.data) return avatarError('Profile not found', 404)

  const bytes = await readLimitedBody(request).catch(() => null)
  if (!bytes) return avatarError('Choose an image that is 4 MB or smaller.', 413)

  try {
    const url = await uploadProfilePhoto(bytes, type.data, user.id)
    return replaceAvatar(supabase, user.id, profile.data.avatar_url, url)
  } catch (error) {
    if (error instanceof ProfilePhotoError) return avatarError(error.message, error.status)
    throw error
  }
}

export async function DELETE() {
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) return signInNotChecked(supabase) ?? avatarError('Unauthorized', 401)

  const profile = await readProfileAvatar(supabase, user.id)
  if (profile.error) return avatarError('Could not load your profile.', 503)
  if (!profile.data) return avatarError('Profile not found', 404)
  return replaceAvatar(supabase, user.id, profile.data.avatar_url, null)
}

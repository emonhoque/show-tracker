import { NextResponse } from 'next/server'
import { z } from 'zod'
import { pronounsSchema } from '@/lib/member-profile'
import { displayNameSchema } from '@/lib/profile'
import { avatarMimeTypes, maxAvatarBytes } from '@/lib/profile-avatar'
import { deleteOwnedBlob, ProfilePhotoError, readLimitedBody, uploadProfilePhoto } from '@/lib/profile-photo.server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { getActiveMember } from '@/lib/active-member.server'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { signInNotChecked } from '@/lib/auth/refusal'

const editableProfile = 'display_name, avatar_url, pronouns'
const maxProfileBytes = maxAvatarBytes + 8192
const avatarContentType = z.enum(avatarMimeTypes)
const profileEditSchema = z.strictObject({
  display_name: displayNameSchema,
  photo: z.instanceof(File).optional(),
  remove_photo: z.literal('yes').optional(),
  // Optional (V2.1 Task 8). Absent keeps the saved pronouns; an empty string clears them. The rules are pronounsSchema's.
  pronouns: z.string().optional(),
}).refine(({ photo, remove_photo }) => !(photo && remove_photo))

function editError(error: string, status: number) {
  return NextResponse.json({ error }, { status })
}

export async function PATCH(request: Request) {
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) return signInNotChecked(supabase) ?? editError('Unauthorized', 401)

  if (!request.headers.get('content-type')?.startsWith('multipart/form-data;')) {
    return editError('Invalid profile details.', 415)
  }
  if (Number(request.headers.get('content-length')) > maxProfileBytes) {
    return editError('Choose an image that is 4 MB or smaller.', 413)
  }
  const body = await readLimitedBody(request, maxProfileBytes).catch(() => null)
  if (!body) return editError('Choose an image that is 4 MB or smaller.', 413)

  const form = await new Response(new Uint8Array(body), { headers: request.headers }).formData().catch(() => null)
  if (!form) return editError('Invalid profile details.', 400)
  if (!displayNameSchema.safeParse(form.get('display_name')).success) {
    return editError('Enter a display name of 1–50 characters.', 400)
  }
  const parsed = profileEditSchema.safeParse(Object.fromEntries(form))
  if (!parsed.success) return editError('Invalid profile details.', 400)
  const { display_name, photo, remove_photo } = parsed.data
  const pronounsInput = pronounsSchema.safeParse(parsed.data.pronouns ?? null)
  if (!pronounsInput.success) return editError(pronounsInput.error.issues[0]?.message ?? 'Check your pronouns.', 400)

  const readProfile = () => supabase.from('profiles').select(editableProfile).eq('id', user.id).maybeSingle()
  const profile = await readProfile()
  if (profile.error) return editError('Could not load your profile.', 503)
  if (!profile.data) return editError('Profile not found', 404)

  const previous = profile.data
  let avatar_url = remove_photo ? null : previous.avatar_url
  // Absent keeps what is saved. Pronouns are written, and compared with what was read, only when they change, so renaming or changing the
  // photo never rewrites or conflicts on them.
  const savedPronouns: string | null = previous.pronouns ?? null
  const pronouns = parsed.data.pronouns === undefined ? savedPronouns : pronounsInput.data
  const pronounsChanged = pronouns !== savedPronouns
  let uploaded: string | null = null
  if (photo) {
    const type = avatarContentType.safeParse(photo.type)
    if (!type.success || photo.size === 0) return editError('Choose a JPEG, PNG, or WebP image.', 415)
    if (photo.size > maxAvatarBytes) return editError('Choose an image that is 4 MB or smaller.', 413)
    try {
      uploaded = await uploadProfilePhoto(Buffer.from(await photo.arrayBuffer()), type.data, user.id)
      avatar_url = uploaded
    } catch (error) {
      if (error instanceof ProfilePhotoError) return editError(error.message, error.status)
      throw error
    }
  }

  if (previous.display_name === display_name && previous.avatar_url === avatar_url && !pronounsChanged) {
    return NextResponse.json(previous)
  }

  // Each value is compared with what was read, so a change made in another session is reported and never overwritten.
  let update = supabase.from('profiles').update(pronounsChanged ? { display_name, avatar_url, pronouns } : { display_name, avatar_url }).eq('id', user.id)
    .eq('display_name', previous.display_name)
  update = previous.avatar_url === null ? update.is('avatar_url', null) : update.eq('avatar_url', previous.avatar_url)
  if (pronounsChanged) update = savedPronouns === null ? update.is('pronouns', null) : update.eq('pronouns', savedPronouns)
  const result = await update.select(editableProfile).maybeSingle()

  if (result.error) {
    // A lost response can follow a committed write. Verify before deleting any upload.
    const latest = await readProfile()
    if (latest.data?.display_name === display_name && latest.data.avatar_url === avatar_url
      && (!pronounsChanged || (latest.data.pronouns ?? null) === pronouns)) {
      if (previous.avatar_url !== avatar_url) await deleteOwnedBlob(previous.avatar_url, user.id)
      return NextResponse.json(latest.data)
    }
    if (result.status >= 400 && result.status < 500 && latest.data?.avatar_url !== uploaded) {
      await deleteOwnedBlob(uploaded, user.id)
    }
    return editError('Could not save your profile. Try again.', 503)
  }
  if (!result.data) {
    await deleteOwnedBlob(uploaded, user.id)
    return editError('Your profile changed in another session. Try saving again.', 409)
  }

  if (previous.avatar_url !== avatar_url) await deleteOwnedBlob(previous.avatar_url, user.id)
  return NextResponse.json(result.data)
}

/**
 * Returns the signed-in member's own profile, verified by the session
 * (never a caller-supplied id). Used by client components as the
 * replacement for the old localStorage identity gate (P1-APP-10).
 */
export async function GET() {
  try {
    const { supabase, user } = await getActiveMember()
    if (!user) {
      return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // app_admins is service-role-only (no authenticated grant), so the admin
    // check runs here, after the session is already verified above. It does not
    // depend on the profile row, so the two reads run together (P9-27).
    const admin = createSupabaseAdminClient()
    const [{ data: profile, error }, { data: adminRow }] = await Promise.all([
      supabase
        .from('profiles')
        .select('id, display_name, avatar_url, username, bio, pronouns')
        .eq('id', user.id)
        .single(),
      admin
        .from('app_admins')
        .select('user_id')
        .eq('user_id', user.id)
        .maybeSingle(),
    ])

    if (error || !profile) {
      console.error('Database error:', error)
      return NextResponse.json({ error: 'Profile not found' }, { status: 404 })
    }

    const response = NextResponse.json({
      id: profile.id,
      display_name: profile.display_name,
      avatar_url: profile.avatar_url,
      username: profile.username ?? null,
      bio: profile.bio ?? null,
      pronouns: profile.pronouns ?? null,
      is_admin: !!adminRow,
    })
    response.headers.set('Cache-Control', 'private, no-store')
    return response
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

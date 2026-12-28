import { NextRequest } from 'next/server'
import { cookies } from 'next/headers'
import { z } from 'zod'
import { adminReply, adminSession } from '@/lib/admin-session.server'
import { STUDIO_PREVIEW_COOKIE, wantsStudioPreview } from '@/lib/studio/server/access.server'

// The switch of Studio. Administrators only, checked here and again by the database function, which writes the change to the audit log. "Preview for
// me" is a cookie of this browser. The answer says nothing about a member or what they made.
export const dynamic = 'force-dynamic'

export interface StudioStatus {
  /** null when the setting cannot be read. */
  enabled: boolean | null
  preview: boolean
}

export async function GET() {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const [setting, preview] = await Promise.all([session.supabase.rpc('feature_enabled', { p_feature: 'studio' }), wantsStudioPreview()])
    return adminReply({ enabled: setting.error ? null : setting.data === true, preview } satisfies StudioStatus)
  } catch (error) {
    console.error('Error in GET /api/admin/studio:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Could not read Studio’s settings.' }, 500)
  }
}

const patchSchema = z.union([z.strictObject({ enabled: z.boolean() }), z.strictObject({ preview: z.boolean() })])

export async function PATCH(request: NextRequest) {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const body = patchSchema.safeParse(await request.json().catch(() => null))
    if (!body.success) return adminReply({ error: 'Choose on or off.' }, 400)
    if ('preview' in body.data) {
      const store = await cookies()
      if (body.data.preview) store.set(STUDIO_PREVIEW_COOKIE, '1', { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 60 * 60 * 24 * 90 })
      else store.delete(STUDIO_PREVIEW_COOKIE)
      return adminReply({ preview: body.data.preview })
    }
    const { error } = await session.supabase.rpc('set_feature_enabled', { p_feature: 'studio', p_enabled: body.data.enabled })
    if (error) {
      if (error.code === '42501') return adminReply({ error: 'Only administrators can change this.' }, 403)
      throw error
    }
    return adminReply({ enabled: body.data.enabled })
  } catch (error) {
    console.error('Error in PATCH /api/admin/studio:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Something went wrong. Try again.' }, 500)
  }
}

import { NextRequest } from 'next/server'
import { cookies } from 'next/headers'
import { z } from 'zod'
import { adminReply, adminSession } from '@/lib/admin-session.server'
import { JOURNAL_PREVIEW_COOKIE, wantsJournalPreview } from '@/lib/journal/server/access.server'

// The Journal for administrators (FT-0077, FT-0079): its switch, the limits of its photo store, and how full that store is. Administrators only,
// checked here and again by each database function, which writes every change to the audit log. The answer holds totals of the whole store and
// nothing about a member, a card or a picture.
export const dynamic = 'force-dynamic'

export interface JournalStore {
  member_mb: number; store_mb: number; notice_percent: number; stop_percent: number
  /** Bytes, with the files that wait to be deleted. */
  used: number
  /** From `notice_percent` on: notice. From `stop_percent` on: stopped, no member can add a photo. */
  state: 'free' | 'notice' | 'stopped'
  tidying: { waiting_files: number; waiting_bytes: number; late_files: number; last_run: string | null; last_deleted: number; last_failures: number; stray_files: number }
}
export interface JournalStatus {
  /** null when the setting cannot be read. */
  enabled: boolean | null
  preview: boolean
  store: JournalStore
}

export async function GET() {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const [setting, preview, store] = await Promise.all([session.supabase.rpc('feature_enabled', { p_feature: 'journal' }), wantsJournalPreview(), session.supabase.rpc('admin_journal_store')])
    if (store.error) throw store.error
    return adminReply({ enabled: setting.error ? null : setting.data === true, preview, store: store.data as JournalStore } satisfies JournalStatus)
  } catch (error) {
    console.error('Error in GET /api/admin/journal:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Could not read the Journal’s settings.' }, 500)
  }
}

const patchSchema = z.union([
  z.strictObject({ enabled: z.boolean() }), z.strictObject({ preview: z.boolean() }),
  z.strictObject({ member_mb: z.number().int().min(1).max(1000), store_mb: z.number().int().min(100).max(1_000_000) }),
])

export async function PATCH(request: NextRequest) {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const body = patchSchema.safeParse(await request.json().catch(() => null))
    if (!body.success) return adminReply({ error: 'Choose 1 to 1,000 MB for a member and 100 to 1,000,000 MB for the store.' }, 400)
    if ('preview' in body.data) {
      const cookieStore = await cookies()
      if (body.data.preview) cookieStore.set(JOURNAL_PREVIEW_COOKIE, '1', { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 60 * 60 * 24 * 90 })
      else cookieStore.delete(JOURNAL_PREVIEW_COOKIE)
      return adminReply({ preview: body.data.preview })
    }
    const { data, error } = 'enabled' in body.data
      ? await session.supabase.rpc('set_feature_enabled', { p_feature: 'journal', p_enabled: body.data.enabled })
      : await session.supabase.rpc('set_journal_limits', { p_member_mb: body.data.member_mb, p_store_mb: body.data.store_mb })
    if (error) {
      if (error.code === '42501') return adminReply({ error: 'Only administrators can change this.' }, 403)
      throw error
    }
    return adminReply('enabled' in body.data ? { enabled: body.data.enabled } : { store: data as JournalStore })
  } catch (error) {
    console.error('Error in PATCH /api/admin/journal:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Something went wrong. Try again.' }, 500)
  }
}

import { NextRequest } from 'next/server'
import { z } from 'zod'
import { adminReply, adminSession } from '@/lib/admin-session.server'
import type { AvailableToRow } from '@/lib/feature-access'
import { readAvailableTo } from '@/lib/feature-admin.server'

// Studio's configuration (FT-0077, FT-0079): who has Studio (set in Access Management), the limits of the photo store of the Journal cards, and how full that store is. Administrators only,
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
  /** Studio's; null when it cannot be read. */
  available: AvailableToRow | null
  store: JournalStore
}

export async function GET() {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const [available, store] = await Promise.all([readAvailableTo(session.supabase, 'studio'), session.supabase.rpc('admin_journal_store')])
    if (store.error) throw store.error
    return adminReply({ available, store: store.data as JournalStore } satisfies JournalStatus)
  } catch (error) {
    console.error('Error in GET /api/admin/journal:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Could not read Studio’s settings.' }, 500)
  }
}

const patchSchema = z.strictObject({ member_mb: z.number().int().min(1).max(1000), store_mb: z.number().int().min(100).max(1_000_000) })

export async function PATCH(request: NextRequest) {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const body = patchSchema.safeParse(await request.json().catch(() => null))
    if (!body.success) return adminReply({ error: 'Choose 1 to 1,000 MB for a member and 100 to 1,000,000 MB for the store.' }, 400)
    const { data, error } = await session.supabase.rpc('set_journal_limits', { p_member_mb: body.data.member_mb, p_store_mb: body.data.store_mb })
    if (error) {
      if (error.code === '42501') return adminReply({ error: 'Only administrators can change this.' }, 403)
      throw error
    }
    return adminReply({ store: data as JournalStore })
  } catch (error) {
    console.error('Error in PATCH /api/admin/journal:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Something went wrong. Try again.' }, 500)
  }
}

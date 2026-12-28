import { NextRequest } from 'next/server'
import { adminReply, adminSession } from '@/lib/admin-session.server'
import { readBadgeInputEpoch } from '@/lib/badges'
import { workOutImport } from '@/lib/data-transfer/effects.server'
import { importRequestSchema, prepareImport } from '@/lib/data-transfer/save.server'
import { importDatabaseError } from '@/lib/show-import/route.server'

// A file with hundreds of shows is counted for every member who was at one of them.
export const maxDuration = 60

/**
 * POST /api/data-transfer/admin/run: saves the approved changes of one file, all or nothing (V2.2.5). Sending the same operation again answers the
 * first result. Changes that alter what members' statistics count are not saved at once (V2.3.1): the first answer is `effect`, what they mean for
 * members, and only a second request with its `print` saves exactly that.
 */
export async function POST(request: NextRequest) {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const parsed = importRequestSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return adminReply({ error: 'The import request is not valid.' }, 400)
    const { operation, kind, format, file_name, rows, print } = parsed.data
    // First, so that a change made while this reads is noticed when saving.
    const epoch = kind === 'shows' || kind === 'venues' || kind === 'groups' ? await readBadgeInputEpoch() : null
    const prepared = await prepareImport(session.supabase, parsed.data)
    if (!prepared.ok) return adminReply({ error: prepared.error }, prepared.status)
    const worked = await workOutImport(kind, prepared.changes, prepared.present, new Date())
    if (worked && !print) return adminReply({ effect: worked.effect })
    if (worked && worked.effect.print !== print) return adminReply({ error: 'Something changed since you checked the effect. Nothing was saved: look at it again.', effect: worked.effect }, 409)
    const { data, error } = await session.supabase.rpc('run_data_import', {
      p_id: operation, p_kind: kind, p_format: format, p_file_name: file_name, p_rows: rows, p_changes: prepared.changes,
      ...(worked ? { p_holds: worked.holds, p_badge_epoch: epoch } : {}),
    })
    if (error) {
      const refused = importDatabaseError(error)
      if (refused.status === 500) console.error('Error saving an import:', error.code)
      return adminReply({ error: refused.error }, refused.status)
    }
    return adminReply({ result: data })
  } catch (error) {
    const known = error as { code?: string; cause?: { code?: string } } | null
    console.error('Error saving an import:', known?.code ?? known?.cause?.code ?? 'unknown')
    return adminReply({ error: 'The import could not be completed.' }, 500)
  }
}

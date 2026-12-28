import { NextRequest } from 'next/server'
import { z } from 'zod'
import { adminReply, adminSession } from '@/lib/admin-session.server'
import { uuidParam } from '@/lib/api-schemas'
import { readBadgeInputEpoch } from '@/lib/badges'
import type { LifecycleStatus } from '@/lib/show-lifecycle'
import { lifecycleEffect } from '@/lib/show-lifecycle.server'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { showLocalToUTC } from '@/lib/time'
import { validateDate, validateTime } from '@/lib/validation'

/*
 * An administrator postpones, cancels, reschedules or restores a show (V2.3.4, FT-0293). One write, by public.set_show_lifecycle on the
 * administrator's own session: the database checks the rights again, keeps every record and tells the members who answered. When the change
 * is about a show in the past, the first request is answered with what it means for members, and only a second one that names it is saved.
 */

const request = z.strictObject({
  action: z.enum(['postpone', 'cancel', 'reschedule', 'restore']),
  /** The state the administrator saw. */
  expected: z.strictObject({ lifecycle_status: z.enum(['postponed', 'cancelled']).nullable(), date_time: z.string().max(40) }),
  date_local: z.string().max(10).optional(),
  time_local: z.string().max(5).optional(),
  effect_print: z.string().max(64).optional(),
})

const STATUS: Record<z.infer<typeof request>['action'], LifecycleStatus | null> = { postpone: 'postponed', cancel: 'cancelled', reschedule: null, restore: null }

export async function POST(incoming: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const id = uuidParam.safeParse((await params).id)
    if (!id.success) return adminReply({ error: 'Invalid show ID' }, 400)
    const parsed = request.safeParse(await incoming.json().catch(() => null))
    if (!parsed.success) return adminReply({ error: 'Invalid request' }, 400)
    const { action, expected, date_local, time_local, effect_print } = parsed.data

    const { data: show, error: showError } = await session.supabase.from('shows').select('date_time, time_local, place:venues(time_zone)').eq('id', id.data)
      .maybeSingle().overrideTypes<{ date_time: string; time_local: string; place: { time_zone: string | null } | null }, { merge: false }>()
    if (showError) throw showError
    if (!show) return adminReply({ error: 'Show not found' }, 404)

    let start = show.date_time, time: string | null = null
    if (action === 'reschedule') {
      const date = validateDate(date_local ?? ''), clock = validateTime(time_local ?? '')
      if (!date.isValid) return adminReply({ error: date.error }, 400)
      if (!clock.isValid) return adminReply({ error: clock.error }, 400)
      time = clock.sanitizedValue!.padStart(5, '0')
      start = showLocalToUTC(date.sanitizedValue!, time, show.place?.time_zone).toISOString()
    } else if (date_local !== undefined || time_local !== undefined) {
      return adminReply({ error: 'Only a new date takes a day and a time' }, 400)
    }

    // The epoch first, so that a change made while this reads is noticed when saving.
    const epoch = await readBadgeInputEpoch()
    const worked = await lifecycleEffect(createSupabaseAdminClient(), id.data, { status: STATUS[action], start, time: time ?? show.time_local }, new Date())
    if (worked && worked.effect.print !== effect_print) {
      return adminReply({
        error: effect_print ? 'Something changed since you checked the effect. Nothing was saved: look at it again.' : 'Check first what this changes for members. Nothing was saved.',
        reason: 'effect', effect: worked.effect,
      }, 409)
    }

    const { data: saved, error } = await session.supabase.rpc('set_show_lifecycle', {
      p_show_id: id.data, p_action: action, p_expected: expected, p_start: action === 'reschedule' ? start : null, p_time_local: time,
      p_holds: worked?.holds ?? [], p_badge_epoch: worked ? epoch : null,
    })
    if (error) {
      if (error.code === '42501') return adminReply({ error: 'Only administrators can postpone, cancel or reschedule a show' }, 403)
      if (error.code === 'P0002') return adminReply({ error: 'Show not found' }, 404)
      if (error.code === 'PT409' || error.code === '55000') return adminReply({ error: error.message, reason: error.details ?? 'state' }, 409)
      if (error.code === '22023') return adminReply({ error: error.message }, 400)
      throw error
    }
    const { date_time, time_local: written, lifecycle_status, rescheduled_from } = saved as { date_time: string; time_local: string; lifecycle_status: LifecycleStatus | null; rescheduled_from: string | null }
    return adminReply({ show: { id: id.data, date_time, time_local: written, lifecycle_status, rescheduled_from } })
  } catch (error) {
    console.error('Error in POST /api/shows/[id]/lifecycle:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Internal server error' }, 500)
  }
}

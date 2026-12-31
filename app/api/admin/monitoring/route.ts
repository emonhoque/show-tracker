import { NextRequest } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { adminReply, adminSession } from '@/lib/admin-session.server'
import { readPushover } from '@/lib/admin-alerts/config.server'
import { alertSettings, CHANNEL_SWITCH, isAlertCategory, type AdminAlertSettings } from '@/lib/admin-alerts/settings'
import { demoRestriction } from '@/lib/demo/restrictions'
import { readPingKey } from '@/lib/monitoring/heartbeat.server'
import { healthChecksOn } from '@/lib/monitoring/health.server'

// Monitoring: what is set up, and the alerts through Pushover with their switches and newest attempts. Full administrators only, checked here and
// again by each database function on their own session; a permission for one area of Administration does not open this. The credentials are the owner's, in the
// deployment's settings: this route says whether they are there, and can neither show nor change them. No page uses it yet (lib/monitoring/README.md).
export const dynamic = 'force-dynamic'

const failed = (method: string, error: unknown) => {
  const code = (error as { code?: string })?.code
  if (code === '42501') return adminReply({ error: 'Only administrators can manage alerts.' }, 403)
  console.error(`Error in ${method} /api/admin/monitoring:`, code ?? 'unexpected')
  return adminReply({ error: 'Something went wrong. Try again.' }, 500)
}

export interface MonitoringStatus {
  alerts: AdminAlertSettings
  /** Whether this deployment signals its scheduled runs to Healthchecks.io, and answers an outside monitor at /api/health. */
  heartbeats: boolean
  health_checks: boolean
}

async function read(supabase: SupabaseClient): Promise<MonitoringStatus> {
  const { data, error } = await supabase.rpc('admin_alert_status')
  if (error) throw error
  return { alerts: alertSettings(readPushover().setup as AdminAlertSettings['setup'], data), heartbeats: readPingKey() !== null, health_checks: healthChecksOn() }
}

export async function GET() {
  try {
    const restricted = demoRestriction('monitoring')
    if (restricted) return restricted
    const session = await adminSession()
    return session.ok ? adminReply(await read(session.supabase)) : session.response
  } catch (error) {
    return failed('GET', error)
  }
}

const patchSchema = z.strictObject({ category: z.string().max(40).optional(), enabled: z.boolean() })

export async function PATCH(request: NextRequest) {
  try {
    const restricted = demoRestriction('monitoring')
    if (restricted) return restricted
    const session = await adminSession()
    if (!session.ok) return session.response
    const body = patchSchema.safeParse(await request.json().catch(() => null))
    if (!body.success || (body.data.category !== undefined && !isAlertCategory(body.data.category))) return adminReply({ error: 'Choose a kind of alert, and on or off.' }, 400)
    const { category, enabled } = body.data
    if (enabled && category === undefined && readPushover().credentials === null) return adminReply({ error: 'Pushover is not set up yet: its two keys are missing or not valid.' }, 409)
    const { error } = await session.supabase.rpc('set_admin_alert_switch', { p_name: category ?? CHANNEL_SWITCH, p_enabled: enabled })
    if (error) throw error
    return adminReply(await read(session.supabase))
  } catch (error) {
    return failed('PATCH', error)
  }
}

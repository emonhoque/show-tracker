import { NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { memberGet } from '@/lib/supabase/member-get'
import { demoRestriction } from '@/lib/demo/restrictions'
import { isDemoMode } from '@/lib/supabase/project-guard'
import { MEMBER_CATEGORIES, REMINDER_LEADS } from '@/lib/notifications/categories'
import { scheduledNotificationsActive } from '@/lib/notifications/availability.server'
import { effectiveChoices, effectiveSettings, saveSchema } from '@/lib/notifications/preferences'
import { signInNotChecked } from '@/lib/auth/refusal'

// The member's notification choices (FT-0227): which categories reach the Notification Center and which push, with quiet hours,
// the time zone they use, when a show reminder arrives, and whether a push may name the show on the lock screen. Read and
// written through the member's own session: the tables are owner-only. In-app and push are independent switches. A category
// the member never touched shows its registry default (lib/notifications/categories.ts).

const noStore = { 'Cache-Control': 'private, no-store' }

async function read(supabase: Awaited<ReturnType<typeof getAuthenticatedUser>>['supabase'], userId: string) {
  const [preferences, settings] = await Promise.all([
    supabase.from('notification_preferences').select('category, in_app, push').eq('user_id', userId),
    supabase.from('notification_settings').select('quiet_enabled, quiet_start, quiet_end, timezone, reminder_lead, lock_screen_details, festival_lead_minutes').eq('user_id', userId).maybeSingle(),
  ])
  if (preferences.error || settings.error) return null
  const choices = effectiveChoices(preferences.data)
  const own = effectiveSettings(settings.data)
  return {
    categories: MEMBER_CATEGORIES.map((category) => ({
      id: category.id, label: category.label, description: category.description,
      inApp: choices[category.id].inApp, push: choices[category.id].push,
    })),
    settings: {
      quietEnabled: own.enabled, quietStart: own.start, quietEnd: own.end, timezone: own.timezone,
      reminderLead: own.reminderLead, lockScreenDetails: own.lockScreenDetails, festivalLeadMinutes: own.festivalLeadMinutes,
    },
    reminderLeads: REMINDER_LEADS,
    // Whether the scheduled notifications run (availability.ts): the page says what works today, so it must know.
    scheduled: scheduledNotificationsActive(),
  }
}

export const GET = memberGet(async ({ supabase, user }) => {
  if (isDemoMode()) {
    const defaults = effectiveChoices([])
    const own = effectiveSettings(null)
    return NextResponse.json({
      demo: true,
      categories: MEMBER_CATEGORIES.map((c) => ({ id: c.id, label: c.label, description: c.description, inApp: defaults[c.id].inApp, push: defaults[c.id].push })),
      settings: { quietEnabled: own.enabled, quietStart: own.start, quietEnd: own.end, timezone: own.timezone, reminderLead: own.reminderLead, lockScreenDetails: own.lockScreenDetails, festivalLeadMinutes: own.festivalLeadMinutes },
      reminderLeads: REMINDER_LEADS,
      scheduled: false,
    }, { headers: noStore })
  }
  const result = await read(supabase, user.id)
  if (!result) return NextResponse.json({ error: 'Your notification choices could not be loaded.' }, { status: 503 })
  return NextResponse.json(result, { headers: noStore })
})

export async function PUT(request: Request) {
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const restricted = demoRestriction('notifications')
  if (restricted) return restricted
  const parsed = saveSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success || (!parsed.data.categories && !parsed.data.settings)) {
    return NextResponse.json({ error: parsed.success ? 'Nothing to save.' : (parsed.error.issues[0]?.message ?? 'Invalid choices.') }, { status: 400 })
  }
  const { categories, settings } = parsed.data
  const { error } = await supabase.rpc('save_my_notification_settings', {
    p_categories: categories ? categories.map((c) => ({ category: c.id, in_app: c.inApp, push: c.push })) : null,
    p_settings: settings ? {
      quiet_enabled: settings.quietEnabled, quiet_start: settings.quietStart, quiet_end: settings.quietEnd, timezone: settings.timezone,
      reminder_lead: settings.reminderLead, lock_screen_details: settings.lockScreenDetails,
      ...(settings.festivalLeadMinutes === undefined ? {} : { festival_lead_minutes: settings.festivalLeadMinutes }),
    } : null,
  })
  if (error) {
    console.error('Error saving notification choices:', error.code)
    return NextResponse.json({ error: 'Your choices could not be saved. Try again.' }, { status: 503 })
  }
  const result = await read(supabase, user.id)
  if (!result) return NextResponse.json({ error: 'Your choices were saved but could not be reloaded.' }, { status: 503 })
  return NextResponse.json(result, { headers: noStore })
}

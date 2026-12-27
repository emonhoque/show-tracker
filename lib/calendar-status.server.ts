import 'server-only'
import { headers } from 'next/headers'
import type { SupabaseClient } from '@supabase/supabase-js'
import { calendarFeedBaseUrl } from '@/lib/calendar-feed'

/** Whether the member's calendar subscription is on, for Getting started (FT-0399). Null where none can be made, or when it could not be read. */
export async function readCalendarSubscribed(supabase: SupabaseClient): Promise<boolean | null> {
  if (!calendarFeedBaseUrl((await headers()).get('host') ?? '')) return null
  const { data, error } = await supabase.rpc('get_my_calendar_feed')
  return error ? null : (data as { active?: unknown } | null)?.active === true
}

import { adminReply, permissionSession } from '@/lib/admin-session.server'
import type { DirectoryGroup } from '@/lib/group-directory'
import { SERIES_COLUMNS } from '@/lib/series'
import { VENUE_PLACE_EMBED, showPlace, type VenuePlace } from '@/lib/place-label'
import { showDay } from '@/lib/show-calendar'
import type { SeriesType } from '@/lib/types'

// MAINT-18 (18E, decision 8): every group with its show count, cities and dates, for Group Management. For whoever may
// manage groups (MIG-163), checked on the server. Read-only, on the person's own session. Removing a group is
// DELETE /api/series/[id], which asks for the stronger permission.

interface Row {
  id: string; slug: string | null; name: string; description: string | null; artwork_url: string | null; type: SeriesType | null
  shows: { city: string | null; date_time: string; venue_place: VenuePlace | null; zone: { time_zone: string | null } | null }[] | null
}

export async function GET() {
  try {
    const session = await permissionSession('groups.manage')
    if (!session.ok) return session.response
    const { data, error } = await session.supabase
      .from('show_series').select(`${SERIES_COLUMNS}, shows(city, date_time, ${VENUE_PLACE_EMBED}, zone:venues(time_zone))`)
      .order('name', { ascending: true }).order('id', { ascending: true })
    if (error) {
      console.error('Error reading the group directory:', error.code ?? 'unknown')
      return adminReply({ error: 'Could not load groups' }, 500)
    }
    const groups: DirectoryGroup[] = ((data ?? []) as unknown as Row[]).map(({ shows, ...group }) => {
      const days = (shows ?? []).map((show) => showDay(show.date_time, show.zone?.time_zone)).sort()
      const cities = [...new Set((shows ?? []).map((show) => show.city?.trim()).filter((city): city is string => Boolean(city)))]
        .sort((a, b) => a.localeCompare(b))
      const places = [...new Set((shows ?? []).map((show) => showPlace(show).trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b))
      return { ...group, show_count: days.length, cities, places, first_date: days[0] ?? null, last_date: days.at(-1) ?? null }
    })
    return adminReply({ groups })
  } catch (error) {
    console.error('Error in GET /api/series/directory:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Internal server error' }, 500)
  }
}

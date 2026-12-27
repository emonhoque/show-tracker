import { NextRequest } from 'next/server'
import { cookies } from 'next/headers'
import { z } from 'zod'
import { adminReply, adminSession } from '@/lib/admin-session.server'
import { isPlaceholderVenueText } from '@/lib/entities'
import { readAll } from '@/lib/statistics-read'
import { pointOf, type VenueGuide } from '@/lib/venue-guide'
import { GUIDE_PREVIEW_COOKIE, wantsGuidePreview } from '@/lib/venue-guide-access.server'

// The switch of the detailed venue guides (DEC-971, MIG-130) and how complete they are. Administrators only, checked here and again by the
// database function, which writes the change to the audit log. "Preview for me" is a cookie of this browser.
export const dynamic = 'force-dynamic'

export interface VenueGuidesStatus {
  /** null when the setting cannot be read. */
  enabled: boolean | null
  preview: boolean
  counts: { venues: number; coordinates: number; ways: number; door: number }
}

type Row = { id: string; name: string } & Pick<VenueGuide, 'latitude' | 'longitude' | 'stations' | 'parking_places' | 'transit_note' | 'parking_note' | 'entry_note' | 'access_note'>

export async function GET() {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const [setting, preview, rows] = await Promise.all([
      session.supabase.rpc('feature_enabled', { p_feature: 'venue_guides' }),
      wantsGuidePreview(),
      readAll<Row>((from, to) => session.supabase.from('venues')
        .select('id, name, latitude, longitude, stations, parking_places, transit_note, parking_note, entry_note, access_note', { count: 'exact' }).order('id').range(from, to), (row) => row.id),
    ])
    const venues = rows.filter((row) => !isPlaceholderVenueText(row.name))
    const having = (has: (row: Row) => unknown) => venues.filter(has).length
    return adminReply({
      enabled: setting.error ? null : setting.data === true, preview,
      counts: {
        venues: venues.length, coordinates: having(pointOf),
        ways: having((row) => row.stations?.length || row.parking_places?.length || row.transit_note || row.parking_note), door: having((row) => row.entry_note || row.access_note),
      },
    } satisfies VenueGuidesStatus)
  } catch (error) {
    console.error('Error in GET /api/admin/venue-guides:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Could not read the guides.' }, 500)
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
      if (body.data.preview) store.set(GUIDE_PREVIEW_COOKIE, '1', { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 60 * 60 * 24 * 90 })
      else store.delete(GUIDE_PREVIEW_COOKIE)
      return adminReply({ preview: body.data.preview })
    }
    const { error } = await session.supabase.rpc('set_feature_enabled', { p_feature: 'venue_guides', p_enabled: body.data.enabled })
    if (error) {
      if (error.code === '42501') return adminReply({ error: 'Only administrators can change this.' }, 403)
      throw error
    }
    return adminReply({ enabled: body.data.enabled })
  } catch (error) {
    console.error('Error in PATCH /api/admin/venue-guides:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Something went wrong. Try again.' }, 500)
  }
}

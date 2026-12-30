import { NextRequest } from 'next/server'
import { permissionSession } from '@/lib/admin-session.server'
import { uuidParam } from '@/lib/api-schemas'
import { companionFailure, jsonBody, reply } from '@/lib/companion/api.server'
import { BRANDING_COLUMNS } from '@/lib/companion/branding.server'
import { brandingInput } from '@/lib/companion/festival-info'
import { stageColorsOf } from '@/lib/companion/stage-colors'
import { updateOrInsert } from '@/lib/supabase/update-or-insert'

/*
 * The festival's own look (FT-0174, D-06; logo, banner and stage colours MIG-145). Used inside Festival Mode and on the
 * festival's group page, colours fitted to each member's own theme. For whoever may manage groups (the database policies ask again, MIG-163).
 *
 * PUT { accent?: "#rrggbb" | null, logo_url?: trusted url | null, banner_url?: trusted url | null, stage_colors?: { stage: "#rrggbb" } }
 *
 * A part left out is unchanged. When nothing is left (no accent, no pictures, no stage colours) the row is removed, so `{ accent: null }`
 * on a festival with only a colour removes the branding exactly as before; on a festival that also has a logo it clears the colour alone.
 */
type Row = { accent: string | null; logo_url: string | null; banner_url: string | null; stage_colors: Record<string, string> }

const isEmpty = (row: Row) => !row.accent && !row.logo_url && !row.banner_url && Object.keys(row.stage_colors).length === 0

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await permissionSession('groups.manage')
    if (!session.ok) return session.response
    const seriesId = uuidParam.safeParse((await params).id)
    if (!seriesId.success) return reply({ error: 'Invalid festival ID' }, 400)
    const parsed = brandingInput.safeParse(await jsonBody(request))
    if (!parsed.success) return reply({ error: parsed.error.issues[0]?.message ?? 'Invalid branding' }, 400)
    const { supabase } = session
    const asked = parsed.data
    const changes: Partial<Row> = {}
    if (asked.accent !== undefined) changes.accent = asked.accent === null ? null : asked.accent.toLowerCase()
    if (asked.logo_url !== undefined) changes.logo_url = asked.logo_url
    if (asked.banner_url !== undefined) changes.banner_url = asked.banner_url
    if (asked.stage_colors !== undefined) changes.stage_colors = stageColorsOf(asked.stage_colors)

    // What is there now decides whether anything would be left. A database without MIG-145 knows only the accent.
    const current = await supabase.from('festival_branding').select(BRANDING_COLUMNS).eq('series_id', seriesId.data).maybeSingle()
    const legacy = current.error?.code === '42703'
    if (current.error && !legacy) return companionFailure(current.error, 'festival branding')
    if (legacy && Object.keys(changes).some((key) => key !== 'accent')) return reply({ error: 'Logos, banners and stage colors are not available yet.' }, 503)
    const before = (legacy ? null : current.data) as Partial<Row> | null
    const after: Row = {
      accent: changes.accent !== undefined ? changes.accent : before?.accent ?? null,
      logo_url: changes.logo_url !== undefined ? changes.logo_url : before?.logo_url ?? null,
      banner_url: changes.banner_url !== undefined ? changes.banner_url : before?.banner_url ?? null,
      stage_colors: changes.stage_colors ?? stageColorsOf(before?.stage_colors),
    }

    if (isEmpty(after)) {
      const { data: removed, error } = await supabase.from('festival_branding').delete().eq('series_id', seriesId.data).select('series_id')
      if (error) return companionFailure(error, 'festival branding')
      // Row-level security removes nothing for anybody else, without an error: a look that is still there was not theirs to remove.
      if (!removed?.length) {
        const { data: left, error: readError } = await supabase.from('festival_branding').select('series_id').eq('series_id', seriesId.data).maybeSingle()
        if (readError) return companionFailure(readError, 'festival branding')
        if (left) return reply({ error: 'You don’t have permission to change this.' }, 403)
      }
      return reply(legacy ? { accent: null } : after)
    }
    const { error } = await updateOrInsert(supabase, 'festival_branding', { series_id: seriesId.data }, changes)
    if (error) return companionFailure(error, 'festival branding')
    return reply(legacy ? { accent: after.accent } : after)
  } catch (error) {
    console.error('API error:', error instanceof Error ? error.message : 'unknown')
    return reply({ error: 'Internal server error' }, 500)
  }
}

import { NextRequest } from 'next/server'
import { uuidParam } from '@/lib/api-schemas'
import { companionFailure, companionSession, jsonBody, reply } from '@/lib/companion/api.server'
import { brandingInput } from '@/lib/companion/festival-info'
import { updateOrInsert } from '@/lib/supabase/update-or-insert'

/*
 * The festival's accent colour (FT-0174, D-06). Used only inside Festival Mode, fitted to each member's own theme. Administrators
 * only (the database policies decide). A null accent removes the branding.
 *
 * PUT { accent: "#rrggbb" | null }
 */
export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await companionSession()
    if (!session) return reply({ error: 'Unauthorized' }, 401)
    const seriesId = uuidParam.safeParse((await params).id)
    if (!seriesId.success) return reply({ error: 'Invalid festival ID' }, 400)
    const parsed = brandingInput.safeParse(await jsonBody(request))
    if (!parsed.success) return reply({ error: parsed.error.issues[0]?.message ?? 'Invalid colour' }, 400)
    const { supabase } = session
    if (parsed.data.accent === null) {
      const { error } = await supabase.from('festival_branding').delete().eq('series_id', seriesId.data)
      if (error) return companionFailure(error, 'festival branding')
      return reply({ accent: null })
    }
    const accent = parsed.data.accent.toLowerCase()
    const { error } = await updateOrInsert(supabase, 'festival_branding', { series_id: seriesId.data }, { accent })
    if (error) return companionFailure(error, 'festival branding')
    return reply({ accent })
  } catch (error) {
    console.error('API error:', error instanceof Error ? error.message : 'unknown')
    return reply({ error: 'Internal server error' }, 500)
  }
}

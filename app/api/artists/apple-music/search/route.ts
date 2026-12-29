import { NextRequest } from 'next/server'
import { z } from 'zod'
import { adminReply, permissionSession } from '@/lib/admin-session.server'
import { claimThrough, searchAppleArtists } from '@/lib/apple-music.server'
import { searchQueryParam } from '@/lib/api-schemas'

// MAINT-20 (20B): Apple Music artist search for administrators (the Apple Music dialog and bulk matching). Whoever may
// manage artists, checked on the server. It spends the shared Apple request budget (public.claim_apple_music_request), so it answers
// 429 with `retry_after` when the budget is used up and 503 when the budget cannot be read. The search term is a query
// parameter of Apple's fixed search endpoint; nothing else reaches Apple. Each result carries the Show Tracker artist that
// already holds that Apple Music identifier, so the picker can say so. Nothing is written.

const querySchema = z.object({ q: searchQueryParam, kind: z.enum(['interactive', 'bulk']) })

export async function GET(request: NextRequest) {
  try {
    const session = await permissionSession('artists.manage')
    if (!session.ok) return session.response
    const { searchParams } = new URL(request.url)
    const parsed = querySchema.safeParse({ q: searchParams.get('q'), kind: searchParams.get('kind') ?? 'interactive' })
    if (!parsed.success) return adminReply({ error: 'Enter an artist name to search for.' }, 400)

    const result = await searchAppleArtists(parsed.data.q, parsed.data.kind, claimThrough(session.supabase))
    if (!result.ok) {
      const { status, ...rest } = result
      const response = adminReply(rest, status)
      if (status === 429 && result.retry_after) response.headers.set('Retry-After', String(result.retry_after))
      return response
    }

    const held = new Map<string, { id: string; artist_name: string }>()
    const ids = result.value.map((candidate) => candidate.id)
    if (ids.length) {
      const { data, error } = await session.supabase.from('artists').select('id, artist_name, apple_music_artist_id').in('apple_music_artist_id', ids)
      // A failed lookup only hides the hint; the database still refuses a duplicate at link time.
      if (error) console.error('Error reading Apple Music associations:', error.code ?? 'unexpected')
      for (const row of (data ?? []) as Array<{ id: string; artist_name: string; apple_music_artist_id: string }>) {
        held.set(row.apple_music_artist_id, { id: row.id, artist_name: row.artist_name })
      }
    }
    return adminReply({ artists: result.value.map((candidate) => ({ ...candidate, show_tracker: held.get(candidate.id) ?? null })), cached: result.cached })
  } catch (error) {
    console.error('Error in GET /api/artists/apple-music/search:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Apple Music search failed' }, 500)
  }
}

import { NextRequest } from 'next/server'
import { z } from 'zod'
import { adminReply, adminSession } from '@/lib/admin-session.server'
import { checkSpotifyArtists } from '@/lib/spotify-check.server'

const schema = z.strictObject({ ids: z.array(z.string().regex(/^[A-Za-z0-9]{22}$/)).min(1).max(20) })

/** POST /api/data-transfer/admin/links: what Spotify says about up to 20 artist profiles a file would link (V2.2.5). Read only. */
export async function POST(request: NextRequest) {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const parsed = schema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return adminReply({ error: 'Invalid request' }, 400)
    return adminReply({ checks: Object.fromEntries(await checkSpotifyArtists(parsed.data.ids)) })
  } catch {
    return adminReply({ error: 'The links could not be checked. Try again.' }, 500)
  }
}

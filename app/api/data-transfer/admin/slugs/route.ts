import { NextRequest } from 'next/server'
import { z } from 'zod'
import { adminReply, adminSession } from '@/lib/admin-session.server'
import { isEntitySlug } from '@/lib/entities'

const TYPES = { artists: 'artist', venues: 'venue', groups: 'group', shows: 'show' } as const
const schema = z.strictObject({ kind: z.enum(['artists', 'venues', 'groups', 'shows']), slugs: z.array(z.string().max(200)).min(1).max(100) })

/** POST /api/data-transfer/admin/slugs: the records that earlier addresses of a file lead to now, for example after a merge (V2.2.5). Read only. */
export async function POST(request: NextRequest) {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const parsed = schema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return adminReply({ error: 'Invalid request' }, 400)
    const found: Record<string, string> = {}
    const queue = [...new Set(parsed.data.slugs)].filter(isEntitySlug)
    await Promise.all(Array.from({ length: Math.min(6, queue.length) }, async () => {
      for (let slug = queue.shift(); slug; slug = queue.shift()) {
        const { data, error } = await session.supabase.rpc('resolve_entity_slug', { p_type: TYPES[parsed.data.kind], p_slug: slug })
        if (error) throw error
        if (typeof data === 'string') found[slug] = data
      }
    }))
    return adminReply({ found })
  } catch (error) {
    console.error('Error resolving addresses for an import:', (error as { code?: string })?.code ?? 'unknown')
    return adminReply({ error: 'The file could not be compared. Try again.' }, 500)
  }
}

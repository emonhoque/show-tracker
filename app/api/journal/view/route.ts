import { z } from 'zod'
import { journalRoute, refuse, reply } from '@/lib/journal/server/route.server'

// How the signed-in member looks at their Journal: the wall or the crate, on every device of theirs.
const body = z.strictObject({ view: z.enum(['wall', 'crate']) })

export const PUT = (request: Request) => journalRoute('saving the view', true, async (db) => {
  const asked = body.safeParse(await request.json().catch(() => null))
  if (!asked.success) return refuse('invalid')
  const { error } = await db.rpc('set_my_journal_view', { p_view: asked.data.view })
  if (error) throw new Error('Could not save the view', { cause: error })
  return reply({ ok: true })
})

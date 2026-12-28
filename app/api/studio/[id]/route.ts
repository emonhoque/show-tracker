import { z } from 'zod'
import { refuse, reply, studioRoute } from '@/lib/studio/server/route.server'

// Deletes one stub or festival of the signed-in member. It works while Studio is off: a member's own data can always go.
export const dynamic = 'force-dynamic'

type Context = { params: Promise<{ id: string }> }
const body = z.strictObject({ revision: z.number().int().positive() })

export const DELETE = (request: Request, { params }: Context) => studioRoute('deleting a creation', false, async (db) => {
  const id = z.uuid().safeParse((await params).id), asked = body.safeParse(await request.json().catch(() => null))
  if (!id.success) return refuse('not_found')
  if (!asked.success) return refuse('invalid')
  const { data, error } = await db.rpc('delete_studio_creation', { p_creation: id.data, p_revision: asked.data.revision })
  if (error || !data) throw new Error('Could not delete the creation', { cause: error })
  const { status, revision, save } = data as { status: 'deleted' | 'not_found' | 'revision'; revision?: number; save?: string }
  if (status === 'deleted') return reply({ ok: true })
  return status === 'revision' ? refuse('revision', { revision, lastSave: save }) : refuse('not_found')
})

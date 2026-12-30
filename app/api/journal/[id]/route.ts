import { z } from 'zod'
import { readCard } from '@/lib/journal/server/cards.server'
import { journalRoute, refuse, reply } from '@/lib/journal/server/route.server'

// One card of the signed-in member. Somebody else's card and one that does not exist get the same answer.
export const dynamic = 'force-dynamic'

type Context = { params: Promise<{ id: string }> }

/** It works while the Journal is off, for the pictures beside the export of a member's data (V2.3.6). */
export const GET = (_request: Request, { params }: Context) => journalRoute('reading a card', false, async (db, userId) => {
  const id = z.uuid().safeParse((await params).id)
  const card = id.success ? await readCard(db, userId, id.data) : null
  return card ? reply(card) : refuse('not_found')
})

const body = z.strictObject({ revision: z.number().int().positive() })

/** Deletes the card with its notes; its files follow a day later. It works while the Journal is off: a member's own data can always go. */
export const DELETE = (request: Request, { params }: Context) => journalRoute('deleting a card', false, async (db) => {
  const id = z.uuid().safeParse((await params).id), asked = body.safeParse(await request.json().catch(() => null))
  if (!id.success) return refuse('not_found')
  if (!asked.success) return refuse('invalid')
  const { data, error } = await db.rpc('delete_journal_card', { p_card: id.data, p_revision: asked.data.revision })
  if (error || !data) throw new Error('Could not delete the card', { cause: error })
  const answer = data as { status: 'deleted' | 'not_found' | 'revision'; revision?: number }
  if (answer.status === 'deleted') return reply({ ok: true })
  return answer.status === 'revision' ? refuse('revision', { revision: answer.revision }) : refuse('not_found')
})

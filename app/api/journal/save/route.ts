import { z } from 'zod'
import { demoRestriction } from '@/lib/demo/restrictions'
import { cardLayoutSchema, cardNotesSchema, LIMITS, photoIdsOf } from '@/lib/journal/layout'
import { saveCard } from '@/lib/journal/server/cards.server'
import { journalRoute, refuse, reply, type RefusalCode } from '@/lib/journal/server/route.server'

// Saves one card of the signed-in member, all or nothing. The answer names the save, the card and the photos kept; only a matching answer lets the
// browser throw its own copies away. The same save number is answered again and never carried out twice.
export const dynamic = 'force-dynamic'

const body = z.strictObject({
  saveId: z.uuid(), cardId: z.uuid(), showId: z.uuid().nullable(), baseRevision: z.number().int().min(0), layout: cardLayoutSchema, notes: cardNotesSchema,
  previewId: z.uuid(), photoIds: z.array(z.uuid()).max(LIMITS.photos),
}).refine(({ layout, photoIds }) => [...photoIdsOf(layout)].sort().join() === [...photoIds].sort().join())

export const POST = (request: Request) => journalRoute('saving a card', false, async (db, userId) => {
  const restricted = demoRestriction('journalSave')
  if (restricted) return restricted
  const asked = body.safeParse(await request.json().catch(() => null))
  if (!asked.success) return refuse('invalid')
  const answer = await saveCard(db, userId, asked.data)
  if ('saved' in answer) return reply(answer.saved)
  const { status, revision, card, photos } = answer.refused
  return refuse(status as RefusalCode, { ...(revision !== undefined && { revision }), ...(card && { cardId: card }), ...(photos && { photoIds: photos }) })
})

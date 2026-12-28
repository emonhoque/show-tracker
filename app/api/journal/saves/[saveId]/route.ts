import { z } from 'zod'
import { readSave } from '@/lib/journal/server/cards.server'
import { journalRoute, reply } from '@/lib/journal/server/route.server'

// Whether a save was carried out, for a browser whose connection broke before the answer. It is answered while the Journal is off, too.
export const dynamic = 'force-dynamic'

export const GET = (_request: Request, { params }: { params: Promise<{ saveId: string }> }) => journalRoute('asking for a save', false, async (db, userId) => {
  const saveId = z.uuid().safeParse((await params).saveId)
  const result = saveId.success ? await readSave(db, userId, saveId.data) : null
  return reply(result ? { done: true, result } : { done: false })
})

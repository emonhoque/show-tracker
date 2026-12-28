import { z } from 'zod'
import { readCardOfShow } from '@/lib/journal/server/cards.server'
import { journalRoute, refuse, reply } from '@/lib/journal/server/route.server'

// The signed-in member's card for one show, for "Your night" on the show page; null when they have none.
export const dynamic = 'force-dynamic'

type Context = { params: Promise<{ showId: string }> }

export const GET = (_request: Request, { params }: Context) => journalRoute('reading the card of a show', true, async (db, userId) => {
  const showId = z.uuid().safeParse((await params).showId)
  return showId.success ? reply({ card: await readCardOfShow(db, userId, showId.data) }) : refuse('not_found')
})

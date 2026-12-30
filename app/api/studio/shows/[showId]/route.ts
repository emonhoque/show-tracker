import { z } from 'zod'
import { readStubOfShow } from '@/lib/studio/server/creations.server'
import { refuse, reply, studioRoute } from '@/lib/studio/server/route.server'

// The signed-in member's ticket stub for one show, for "Your night" on the show page; null when it is not torn.
export const dynamic = 'force-dynamic'

type Context = { params: Promise<{ showId: string }> }

export const GET = (_request: Request, { params }: Context) => studioRoute('reading the stub of a show', 'ticket_stubs', async (db, userId) => {
  const showId = z.uuid().safeParse((await params).showId)
  return showId.success ? reply({ stub: await readStubOfShow(db, userId, showId.data) }) : refuse('not_found')
})

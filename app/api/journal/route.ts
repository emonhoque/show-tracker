import { readJournal } from '@/lib/journal/server/cards.server'
import { journalRoute, reply } from '@/lib/journal/server/route.server'

// The signed-in member's Journal (FT-0077): their cards, the shows they can make one for, and what their photos take.
export const dynamic = 'force-dynamic'

export const GET = () => journalRoute('reading it', true, async (db, userId) => reply(await readJournal(db, userId, new Date())))

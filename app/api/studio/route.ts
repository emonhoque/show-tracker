import { z } from 'zod'
import { demoRestriction } from '@/lib/demo/restrictions'
import { readMyFeatures } from '@/lib/feature-access.server'
import { readFestival, readStub } from '@/lib/studio/check'
import type { KeepRequest } from '@/lib/studio/client'
import { keepCreation, readStudio } from '@/lib/studio/server/creations.server'
import { refuse, reply, studioRoute } from '@/lib/studio/server/route.server'

// The signed-in member's Studio (FT-0390, FT-0395): their ticket stubs and dream festivals, and the shows a stub can be torn for.
export const dynamic = 'force-dynamic'

export const GET = () => studioRoute('reading it', 'studio', async (db, userId) => {
  const [studio, on] = await Promise.all([readStudio(db, userId, new Date()), readMyFeatures(db)])
  // What an administrator has off is kept and not shown; Settings, Account has it for download and deletion.
  return reply({ ...studio, ...(on.ticket_stubs === 'off' && { stubs: [] }), ...(on.dream_festivals === 'off' && { festivals: [] }) })
})

const head = { member: z.uuid(), saveId: z.uuid(), id: z.uuid(), baseRevision: z.number().int().min(0).max(1_000_000_000) }
const body = z.discriminatedUnion('kind', [
  z.strictObject({ ...head, kind: z.literal('stub'), showId: z.uuid().nullable(), document: z.unknown() }),
  z.strictObject({ ...head, kind: z.literal('festival'), document: z.unknown() }),
])

/** Saves one creation, all or nothing. The same save number is answered again and never carried out twice. */
export const POST = (request: Request) => studioRoute('saving a creation', null, async (db, userId) => {
  const restricted = demoRestriction('studioSave')
  if (restricted) return restricted
  const asked = body.safeParse(await request.json().catch(() => null))
  if (!asked.success) return refuse('invalid')
  const { member, ...one } = asked.data
  // Sent by a tab that is still open from before another member signed in.
  if (member !== userId) return refuse('other_member')
  const document = one.kind === 'stub' ? readStub(one.document) : readFestival(one.document)
  if (!document) return refuse('invalid')
  const answer = await keepCreation(db, userId, { ...one, document } as KeepRequest, new Date())
  if (!('refused' in answer)) return reply(answer)
  const { status, revision, save } = answer.refused
  return refuse(status as Exclude<typeof status, 'saved'>, { ...(revision !== undefined && { revision }), ...(save && { lastSave: save }) })
})

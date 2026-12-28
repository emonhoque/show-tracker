import { z } from 'zod'
import { demoRestriction } from '@/lib/demo/restrictions'
import { MULTIPART_ALLOWANCE_BYTES } from '@/lib/image-limits'
import { checkedPhoto, JOURNAL_FILE_BYTES, sendPhoto } from '@/lib/journal/server/photos.server'
import { journalRoute, refuse, reply } from '@/lib/journal/server/route.server'

// One picture for a card of the signed-in member (FT-0079), to the private store. The browser made it small already; nothing here trusts that. The same
// photo number sent again goes on where it stopped, so a broken connection never leaves two copies.
export const dynamic = 'force-dynamic'

const fields = z.object({ photoId: z.uuid(), cardId: z.uuid(), kind: z.enum(['photo', 'preview']) })

export const POST = (request: Request) => journalRoute('sending a photo', false, async (db) => {
  const restricted = demoRestriction('upload')
  if (restricted) return restricted
  // Refused before it is read; the hosting platform has a limit of its own above this one.
  const declared = Number(request.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > JOURNAL_FILE_BYTES + MULTIPART_ALLOWANCE_BYTES) return refuse('too_large')
  const form = await request.formData().catch(() => null), file = form?.get('file')
  if (!form || !file || typeof file === 'string') return refuse('not_received')
  const asked = fields.safeParse({ photoId: form.get('photoId'), cardId: form.get('cardId'), kind: form.get('kind') })
  if (!asked.success) return refuse('invalid')
  const photo = checkedPhoto(new Uint8Array(await file.arrayBuffer()), file.type)
  if ('code' in photo) return refuse(photo.code)
  const sent = await sendPhoto(db, { id: asked.data.photoId, cardId: asked.data.cardId, kind: asked.data.kind, bytes: photo.bytes })
  return 'code' in sent ? refuse(sent.code) : reply({ photoId: asked.data.photoId, bytes: sent.bytes })
})

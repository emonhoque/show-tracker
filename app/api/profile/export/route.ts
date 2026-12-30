import { NextResponse } from 'next/server'
import { z } from 'zod'
import { exportingMember } from '@/lib/accounts/export.server'
import { PAGE_NOT_NAMED, pageNames } from '@/lib/auth/page-member.server'
import { RECENT_SIGN_IN_MS, signedInWithin } from '@/lib/auth/session-kind'
import { signInNotChecked } from '@/lib/auth/refusal'
import { PERSONAL_FORMATS, writePersonalExport } from '@/lib/personal-export/file'
import { readExportPhotos } from '@/lib/personal-export/photos.server'
import { readPersonalExport } from '@/lib/personal-export/read.server'
import { logStatisticsError } from '@/lib/statistics-read'
import { isDemoMode } from '@/lib/supabase/project-guard'

const bodySchema = z.strictObject({ format: z.enum([...PERSONAL_FORMATS, 'photos']) })
const noStore = { 'Cache-Control': 'private, no-store' }
const refuse = (status: number, error: string, more: object = {}) => NextResponse.json({ error, ...more }, { status, headers: noStore })

/**
 * POST /api/profile/export: the signed-in member's own data as one file (FT-0250). The member is the session's; there is no parameter for
 * anyone else, and an administrator has no other way either. Everything is read with the member's own rights, sent directly and kept nowhere.
 * A member whose account is scheduled to be deleted can still do this; it is the only answer the API gives them.
 * "photos" is no file but the addresses of their Journal photos, which the browser puts into one.
 * It asks for a recent sign-in, as a change of the email address does, and allows 5 in an hour.
 */
export async function POST(request: Request) {
  const { supabase, user } = await exportingMember()
  if (!user) return signInNotChecked(supabase) ?? refuse(401, 'Unauthorized')
  const parsed = bodySchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return refuse(400, 'Choose a format.')
  if (!await pageNames(user.id)) return refuse(409, PAGE_NOT_NAMED)
  // Every visitor of the demo has made-up data and no password to enter again.
  if (!isDemoMode() && !signedInWithin((await supabase.auth.getClaims()).data?.claims, RECENT_SIGN_IN_MS)) {
    return refuse(403, 'For your security, sign in again before downloading your data.', { signInAgain: true })
  }
  const { data: wait, error } = await supabase.rpc('begin_personal_export')
  if (error || typeof wait !== 'number') {
    logStatisticsError('personal export, limit', error)
    return refuse(503, 'Your data could not be prepared. Try again.')
  }
  if (wait > 0) {
    const minutes = Math.ceil(wait / 60)
    return refuse(429, `You have downloaded your data 5 times in the last hour. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`)
  }
  try {
    if (parsed.data.format === 'photos') return NextResponse.json(await readExportPhotos({ db: supabase, userId: user.id }), { headers: noStore })
    const { name, type, body } = writePersonalExport(await readPersonalExport(supabase, user.id), parsed.data.format)
    return new Response(body as BodyInit, { headers: { ...noStore, 'Content-Type': type, 'Content-Disposition': `attachment; filename="${name}"`, 'X-Content-Type-Options': 'nosniff' } })
  } catch (failure) {
    logStatisticsError('personal export', failure)
    return refuse(500, 'Your data could not be prepared. Try again.')
  }
}

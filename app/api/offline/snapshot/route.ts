import { createHash } from 'node:crypto'
import { NextResponse, type NextRequest } from 'next/server'
import { buildOfflineSnapshot, readOfflineVersion } from '@/lib/offline/snapshot.server'
import { signInNotChecked } from '@/lib/auth/refusal'
import { readAuthenticatedUser } from '@/lib/supabase/server'

/*
 * The member's offline copy (FT-0275): GET only. Read-only by design: there is no route that accepts anything back from an
 * offline device, so nothing can be queued, replayed or merged.
 *
 * 200  the snapshot, with an ETag over its content; the browser stores it on the device (lib/offline/store.ts)
 * 304  the device's copy (If-None-Match) is still current: nothing is sent again
 * 401  no member session: the device deletes its copy; 403 for a suspended member, who loses it too
 * 503  the Auth server or the database could not answer: the device keeps its copy and tries again later
 *
 * The tag is "<copy>" or "<copy>.<version>". <copy> is a digest of the copy itself. <version> stands for the rows it is made of, and lets the
 * next check answer 304 from one short question instead of building the copy again (DR-474 (5)). A copy gets its version only when a second
 * reading confirmed it, whole: a part that could not be read once is then asked for again, as before, and never taken for current.
 *
 * Never cached by the browser, a CDN or the service worker (private, no-store; /api/* is network-only in public/sw.js).
 */

const HEADERS = { 'Cache-Control': 'private, no-store', Vary: 'Cookie' }

export async function GET(request: NextRequest) {
  try {
    const { supabase, user, unavailable } = await readAuthenticatedUser()
    if (!user) {
      return unavailable
        ? NextResponse.json({ error: 'Could not check your session. Try again shortly.' }, { status: 503, headers: HEADERS })
        : signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: HEADERS })
    }
    // A proxy may weaken a tag (W/"…"); the copy is byte-for-byte the same either way.
    const sent = (request.headers.get('if-none-match') ?? '').split(',').map((tag) => tag.trim().replace(/^W\//, '')).filter(Boolean)
    const unchanged = (tag: string) => new NextResponse(null, { status: 304, headers: { ...HEADERS, ETag: tag } })
    const now = new Date()
    const version = sent.length ? await readOfflineVersion(supabase, user.id, now) : null // a first copy has nothing to compare
    const current = version && sent.find((tag) => tag.endsWith(`.${version}"`))
    if (current) return unchanged(current)
    const snapshot = await buildOfflineSnapshot(supabase, user.id, now)
    // The tag covers everything except the moment of reading, so an unchanged copy keeps its tag.
    const copy = createHash('sha256').update(JSON.stringify({ ...snapshot, generatedAt: null })).digest('base64url').slice(0, 32)
    if (sent.some((tag) => tag.replace(/^"|"$/g, '').split('.')[0] === copy)) return unchanged(version && !snapshot.incomplete.length ? `"${copy}.${version}"` : `"${copy}"`)
    return NextResponse.json(snapshot, { headers: { ...HEADERS, ETag: `"${copy}"` } })
  } catch (error) {
    console.error('Offline copy failed:', error instanceof Error ? error.message : 'unknown')
    return NextResponse.json({ error: 'Could not prepare your saved shows' }, { status: 503, headers: HEADERS })
  }
}

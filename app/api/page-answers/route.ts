import { NextResponse, type NextRequest } from 'next/server'
import { laterAnswers } from '@/lib/page-answers.server'
import { claimedMemberId, memberCheckFailed, sharingSession } from '@/lib/supabase/server'
import { isTabPage } from '@/lib/tab-answers'
import { tabReads } from '@/lib/tab-reads.server'
import { sessionNotChecked } from '@/lib/supabase/session-renewal'

const PRIVATE = { 'Cache-Control': 'private, no-store' }

/**
 * The answers a tab's page opens on, for a browser that already has the page's frame (lib/tabs-ahead.ts): one request in place of one for
 * each, and each answer is sent as soon as it is there: its address on one line and the JSON its own route answers with on the next. The
 * routes' own GET handlers run here, so the session check, the rules and the filtering are theirs. A read that fails has no line, and the page
 * then asks for it itself.
 */
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl
  const page = searchParams.get('page')
  if (!isTabPage(page)) return NextResponse.json({ error: 'Unknown page' }, { status: 400, headers: PRIVATE })
  let unchecked = false
  const answers = await sharingSession(async () => {
    if (await claimedMemberId()) return laterAnswers(tabReads(page, searchParams.get('sections') === '1'))
    unchecked = await memberCheckFailed()
    return null
  })
  if (unchecked) return sessionNotChecked(request.nextUrl.pathname)
  if (!answers) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: PRIVATE })

  const encoder = new TextEncoder()
  let left = false
  const lines = new ReadableStream<Uint8Array>({
    async start(controller) {
      await Promise.all(Object.entries(answers).map(async ([url, answer]) => {
        const read = await answer
        if (read && !left && !read.text.includes('\n')) controller.enqueue(encoder.encode(`${url}\n${read.text}\n`))
      }))
      if (!left) controller.close()
    },
    cancel() { left = true },
  })
  // Plain text, because that is compressed on its way; hosts leave the types made for lines as they are.
  return new Response(lines, { headers: { ...PRIVATE, 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' } })
}

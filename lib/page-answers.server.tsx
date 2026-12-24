import 'server-only'
import type { ReactNode } from 'react'
import { headers } from 'next/headers'
import { connection, NextRequest } from 'next/server'
import { PageAnswersProvider } from '@/lib/page-answers'
import { getAuthenticatedUser } from '@/lib/supabase/server'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- each route types its own parameters
type GetHandler = (request: NextRequest, context: any) => Promise<Response>

/** One read of a page: the address its component asks for, that route's own GET handler, and the address's parameters. */
export interface PageRead {
  url: string
  handler: GetHandler
  params?: Record<string, string>
  /** What else the page asks for once it has this answer (the festival a show belongs to): read right after it, in the same trip. */
  then?: (answer: never) => PageRead[]
}

/** A page opens without an answer that takes longer than this; its component then reads it as it does everywhere else. */
const PATIENCE_MS = 2500

/**
 * A page's content with its data. Runs the API routes' own GET handlers in this request, so the session check, the rules, the
 * filtering and the JSON are the route's and there is one implementation; only the second trip from the browser is saved. A read
 * that fails, or is slow, is left to the component, which shows its own loading, sign-in and error states. Nothing is cached here.
 */
export async function PageAnswers({ reads, children }: { reads: PageRead[]; children: ReactNode }) {
  await connection() // never at build time: there is no member then
  const [{ user }, answers, phone] = await Promise.all([getAuthenticatedUser(), answersOf(reads), fromPhone()])
  if (!user) return children
  return (
    <PageAnswersProvider member={user.id} at={requestTime()} answers={Object.fromEntries(answers)} phone={phone}>
      {children}
    </PageAnswersProvider>
  )
}

const requestTime = () => Date.now()

/** A guess, from what the browser calls itself: a wrong one costs a request or a moment's wait, never a wrong page. */
export async function fromPhone(): Promise<boolean> {
  return /\bMobile\b/.test((await headers()).get('user-agent') ?? '')
}

async function answersOf(reads: PageRead[]): Promise<Array<[string, string]>> {
  return (await Promise.all(reads.map(async (read) => {
    const answer = await answerOf(read)
    if (!answer) return []
    return [answer, ...(read.then ? await answersOf(read.then(JSON.parse(answer[1]) as never)) : [])]
  }))).flat()
}

async function answerOf({ url, handler, params }: PageRead): Promise<[string, string] | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<null>((resolve) => { timer = setTimeout(resolve, PATIENCE_MS, null) })
  const read = (async (): Promise<[string, string] | null> => {
    const response = await handler(new NextRequest(new URL(url, 'http://page.internal')), { params: Promise.resolve(params ?? {}) })
    return response.status === 200 ? [url, await response.text()] : null
  })().catch(() => null) // the route logs its own failure
  try {
    return await Promise.race([read, late])
  } finally {
    clearTimeout(timer)
  }
}

import 'server-only'
import { Suspense, type ReactNode } from 'react'
import { headers } from 'next/headers'
import { connection, NextRequest } from 'next/server'
import { PageAnswersProvider, type LaterAnswer, type LaterAnswers } from '@/lib/page-answers'
import { claimedMemberId, getAuthenticatedUser } from '@/lib/supabase/server'
import { FRAME_HEADER } from '@/lib/tab-answers'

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

/** An answer that takes longer than this is given up; the component then reads it as it does everywhere else. */
const PATIENCE_MS = 2500
/** The same for an answer that follows its page: nobody looks at an empty screen meanwhile, and asking again would only start over. */
const LATER_PATIENCE_MS = 10_000
/**
 * How long a full load holds the page back for its answers. Within it a member sees the finished page first; beyond it the page's frame is
 * sent, so that something is on screen and the scripts load, and the content follows in the same response. Content that just misses it
 * comes much later than its answers do, because a slow phone first starts the frame's code: so this is not made short.
 */
const HOLD_MS = 800

/**
 * A page's content with its data. Runs the API routes' own GET handlers in this request, so the session check, the rules, the
 * filtering and the JSON are the route's and there is one implementation; only the second trip from the browser is saved. A read
 * that fails, or is slow, is left to the component, which shows its own loading, sign-in and error states. Nothing is cached here.
 *
 * A page opened by a tap is sent at once, and the answers follow it (`later`): what this device already holds is on screen meanwhile, and
 * the component's own requests are met by them. A full load waits a moment for them, because then the server draws the finished page.
 */
export async function PageAnswers({ reads, children }: { reads: PageRead[]; children: ReactNode }) {
  await connection() // never at build time: there is no member then
  if (await fromTap()) {
    // Fetched ahead without its data (lib/tabs-ahead.ts): nothing is read for a page nobody has opened yet.
    const later = (await headers()).has(FRAME_HEADER) ? undefined : laterAnswers(reads)
    const [member, phone] = await Promise.all([claimedMemberId(), fromPhone()])
    if (!member) return children
    return <PageAnswersProvider tapped member={member} at={requestTime()} answers={NO_ANSWERS} later={later} phone={phone}>{children}</PageAnswersProvider>
  }
  const answers = answersOf(reads)
  const [{ user }, phone] = await Promise.all([getAuthenticatedUser(), fromPhone()])
  if (!user) return children
  const page = (texts: Array<[string, string]>) => (
    <PageAnswersProvider member={user.id} at={requestTime()} answers={Object.fromEntries(texts)} phone={phone}>{children}</PageAnswersProvider>
  )
  const early = await within(answers, HOLD_MS)
  if (early) return page(early)
  return <Suspense fallback={page([])}><Answered answers={answers} page={page} /></Suspense>
}

const NO_ANSWERS = {}

async function Answered({ answers, page }: { answers: Promise<Array<[string, string]>>; page: (texts: Array<[string, string]>) => ReactNode }) {
  return page(await answers)
}

const requestTime = () => Date.now()

/** Asked for by the router inside the open application, not by opening an address. Browsers that do not say so count as a full load. */
export async function fromTap(): Promise<boolean> {
  return (await headers()).get('sec-fetch-dest') === 'empty'
}

/** A guess, from what the browser calls itself: a wrong one costs a request or a moment's wait, never a wrong page. */
export async function fromPhone(): Promise<boolean> {
  return /\bMobile\b/.test((await headers()).get('user-agent') ?? '')
}

async function answersOf(reads: PageRead[]): Promise<Array<[string, string]>> {
  return (await Promise.all(reads.map(async (read) => {
    const answer = await answerOf(read, PATIENCE_MS)
    if (!answer) return []
    return [[read.url, answer] as [string, string], ...(read.then ? await answersOf(read.then(JSON.parse(answer) as never)) : [])]
  }))).flat()
}

/** Starts the reads and hands each answer over as it arrives. */
export function laterAnswers(reads: PageRead[]): LaterAnswers {
  return Object.fromEntries(reads.map((read) => [read.url, laterAnswer(read)]))
}

async function laterAnswer(read: PageRead): Promise<LaterAnswer | null> {
  const text = await answerOf(read, LATER_PATIENCE_MS)
  if (text === null) return null
  const more = read.then?.(JSON.parse(text) as never) ?? []
  return more.length > 0 ? { text, more: laterAnswers(more) } : { text }
}

/** What a promise that never fails gives in time, or null. */
export async function within<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<null>((resolve) => { timer = setTimeout(resolve, ms, null) })
  try {
    return await Promise.race([promise, late])
  } finally {
    clearTimeout(timer)
  }
}

function answerOf({ url, handler, params }: PageRead, patience: number): Promise<string | null> {
  const read = (async (): Promise<string | null> => {
    const response = await handler(new NextRequest(new URL(url, 'http://page.internal')), { params: Promise.resolve(params ?? {}) })
    return response.status === 200 ? await response.text() : null
  })().catch(() => null) // the route logs its own failure
  return within(read, patience)
}

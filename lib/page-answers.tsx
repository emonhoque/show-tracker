'use client'

/*
 * What a page's API answers were, so a page opens with its content instead of asking for it after it has opened.
 *
 * Two sources, one hook (`useFirstAnswer`):
 * - The page brings them. The server page runs the route's own GET handler for this member (lib/page-answers.server.tsx) and hands
 *   the same JSON over with the page, so the first render already has it and no second request is made. After a tap the page does not wait
 *   for them: it opens at once and they follow in the same response. The page's components ask for their data as always, and their requests
 *   are met by the answers on their way (`onTheirWay`) instead of being sent.
 * - This tab kept them. An answer read a few minutes ago is shown at once when its page is opened again or returned to, and is
 *   always read again behind it, so what other members changed meanwhile replaces it.
 *
 * The rules that keep this private and correct:
 * - In this tab's memory alone: never stored on the device, never in the service worker, never on the server.
 * - One member's. A page made for another member, a request answered 401 and signing out all empty it (`forgetAnswers`).
 * - Never older than the member's own last change: anything sent to the server that is not a plain read empties it, when it is sent
 *   and again when it is answered, and an answer that was under way at that moment is not kept.
 * - Off until the layout or a page turns it on, so a component on its own simply reads its data as it always did.
 */

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { useIsClient } from '@/lib/hooks/browser-state'

/** Answers a page was given, by the address the browser would have asked, as the JSON text the route answered with. */
export type PageAnswerTexts = Readonly<Record<string, string>>
/** An answer still being read when its page was sent: null when it could not be read. `more`: what is read once this one is known. */
export interface LaterAnswer { text: string; more?: LaterAnswers }
export type LaterAnswers = Readonly<Record<string, Promise<LaterAnswer | null>>>
interface Given { member: string; at: number; answers: PageAnswerTexts; /** Asked for by a phone. */ phone: boolean; /** They follow the page. */ later?: LaterAnswers }
export interface FirstAnswer<T> {
  data: T
  /** It came with this page just now: nothing needs to be read. Otherwise it is shown while it is read again. */
  current: boolean
}

/** A page that took longer than this to arrive, or a device whose clock is wrong, reads its data again behind what it shows. */
const CURRENT_MS = 15_000
const KEPT_MS = 10 * 60_000
const MAX_KEPT = 80
/** Sent by the app on its own and changing nothing a kept answer holds. */
const HARMLESS = [/^\/api\/badges\/evaluate$/, /^\/api\/notifications(?:\/|$)/, /^\/_vercel\//]

let account: string | null = null
/** Goes up with every change: an answer asked for under an earlier number is not kept. */
let changes = 0
const kept = new Map<string, { text: string; at: number }>()
/** Pages' own answers that have been shown. The router can put the same page back later; its answers are then of the past. */
const shown = new WeakSet<object>()
/** Answers that follow a page which has just been opened, by address: a request for one of them waits for it instead of being sent. */
const onTheirWay = new Map<string, Promise<LaterAnswer | null>>()
/** How long an answer that has arrived still meets requests: the page's components ask within the same moment, not all at once. */
const JUST_ARRIVED_MS = 2_000

const GivenContext = createContext<Given | null>(null)

/** Drops every kept answer. */
export function forgetAnswers() {
  changes += 1
  kept.clear()
  onTheirWay.clear()
}

function useAccount(id: string | null) {
  useEffect(() => {
    if (id !== account) forgetAnswers()
    account = id
    if (id) watchRequests()
  }, [id])
}

/** In the root layout: whose answers this tab may keep. */
export function AnswerMemory({ account: id }: { account: string | null }) {
  useAccount(id)
  return null
}

/** Around a page's content: the answers it was given (lib/page-answers.server.tsx). */
export function PageAnswersProvider({ member, at, answers, phone, later, children }: Given & { children: ReactNode }) {
  // Before the components inside ask for anything, which they do as soon as they are on screen.
  useState(() => { if (later) expect(member, later) })
  useAccount(member)
  useEffect(() => {
    if (shown.has(answers)) return
    shown.add(answers)
    for (const [url, text] of Object.entries(answers)) keep(url, text)
  }, [answers])
  return <GivenContext value={{ member, at, answers, phone }}>{children}</GivenContext>
}

function keep(url: string, text: string) {
  kept.delete(url)
  kept.set(url, { text, at: Date.now() })
  if (kept.size > MAX_KEPT) kept.delete(kept.keys().next().value!)
}

/** The same address however often it is asked: some requests carry a number (`v`) that only tells them apart. */
function askedFor({ pathname, search }: URL): string {
  if (!search) return pathname
  const kept = search.slice(1).split('&').filter((part) => !part.startsWith('v=')).join('&')
  return kept ? `${pathname}?${kept}` : pathname
}

/** Notes the answers that follow a page. Not on the server, not for another account than this tab's, and once for each page. */
function expect(member: string, later: LaterAnswers) {
  if (typeof window === 'undefined' || member !== account || shown.has(later)) return
  shown.add(later)
  for (const [url, answer] of Object.entries(later)) {
    onTheirWay.set(url, answer)
    const over = () => { if (onTheirWay.get(url) === answer) onTheirWay.delete(url) }
    answer.then((read) => {
      if (onTheirWay.get(url) !== answer) return // something was changed meanwhile
      if (read?.more) expect(member, read.more)
      setTimeout(over, read ? JUST_ARRIVED_MS : 0)
    }, over)
  }
}

/** The answer that is already on its way to this page, as the response a request for it gets; null when the request has to be sent. */
async function arriving(url: URL, signal: AbortSignal | null | undefined): Promise<Response | null> {
  const answer = onTheirWay.get(askedFor(url))
  if (!answer) return null
  signal?.throwIfAborted()
  let stop = () => {}
  const aborted = new Promise<never>((_, reject) => { stop = () => reject(signal?.reason); signal?.addEventListener('abort', stop, { once: true }) })
  try {
    const read = await Promise.race([answer.catch(() => null), aborted])
    // Not read, or something was changed while it was on its way: asked for again.
    if (!read || onTheirWay.get(askedFor(url)) !== answer) return null
    return new Response(read.text, { status: 200, headers: { 'Content-Type': 'application/json' } })
  } finally {
    signal?.removeEventListener('abort', stop)
  }
}

/** The answer this tab last had for an address, or null. */
export function keptAnswer<T>(url: string): T | null {
  const answer = kept.get(url)
  return answer && Date.now() - answer.at < KEPT_MS ? JSON.parse(answer.text) as T : null
}

/**
 * The answer a component can render first, before it reads anything; null when it has to wait for its own read. It belongs to the
 * component's first address: once that changes, and if it changes back, the component reads.
 */
export function useFirstAnswer<T>(url: string | null): FirstAnswer<T> | null {
  const first = useFirstAnswers<T>(url === null ? [] : [url])
  return first && { data: first.data[0], current: first.current }
}

/** The same for a component that stands on several addresses at once: all of them, or null. */
export function useFirstAnswers<T>(urls: readonly string[]): FirstAnswer<T[]> | null {
  const given = useContext(GivenContext)
  const key = urls.join('\n')
  const [first, setFirst] = useState(() => {
    const answers = urls.map((url) => firstAnswer<T>(given, url)).filter((answer) => answer !== null)
    const answer = answers.length > 0 && answers.length === urls.length
      ? { data: answers.map(({ data }) => data), current: answers.every(({ current }) => current) } : null
    return { key, answer }
  })
  if (first.key !== key) setFirst({ key, answer: null })
  return first.key === key ? first.answer : null
}

/**
 * Whether a page may draw its content now. On the server and while the browser takes the page over: only for a phone whose page brought
 * its answers, so a page opened from a notification or a link shows them with its first paint, before any code has run. A wider screen
 * arranges these pages differently, which the server cannot know, so it waits for the browser as before.
 */
export function useOpensDrawn(): boolean {
  const client = useIsClient()
  return Boolean(useContext(GivenContext)?.phone) || client
}

/** When the server drew the page around this component; null where it brought no answers. The same on the server and in the browser. */
export function useDrawnAt(): number | null {
  return useContext(GivenContext)?.at ?? null
}

function firstAnswer<T>(given: Given | null, url: string): FirstAnswer<T> | null {
  const text = given && !shown.has(given.answers) ? given.answers[url] : undefined
  if (given && text !== undefined) return { data: JSON.parse(text) as T, current: Math.abs(Date.now() - given.at) < CURRENT_MS }
  const data = typeof window === 'undefined' ? null : keptAnswer<T>(url)
  return data === null ? null : { data, current: false }
}

/**
 * Call it as a read begins, and what it returns with the data that arrived: the answer is kept unless something was changed
 * meanwhile. It says whether the data differs from what was kept, so a page showing that already need not render again.
 */
export function answerKeeper(url: string) {
  const asked = changes
  return (data: unknown): boolean => {
    if (!account || asked !== changes) return true
    const text = JSON.stringify(data)
    const before = kept.get(url)?.text
    keep(url, text)
    return text !== before
  }
}

let watching = false
/** Sees every request this tab sends, so no change can be made anywhere in the app without the kept answers going. */
function watchRequests() {
  if (watching) return
  watching = true
  const send = window.fetch
  window.fetch = async function watchedFetch(input: RequestInfo | URL, init?: RequestInit) {
    const request = typeof input === 'object' && 'url' in input ? input : null
    const url = new URL(request?.url ?? String(input), window.location.href)
    const { origin, pathname } = url
    if (origin !== window.location.origin) return send.call(window, input, init)
    const method = (init?.method ?? request?.method ?? 'GET').toUpperCase()
    const changing = method !== 'GET' && method !== 'HEAD' && !HARMLESS.some((path) => path.test(pathname))
    if (changing) forgetAnswers()
    if (method === 'GET' && onTheirWay.size > 0) {
      const answer = await arriving(url, init?.signal ?? request?.signal)
      if (answer) return answer
    }
    try {
      const response = await send.call(window, input, init)
      if (response.status === 401 && pathname.startsWith('/api/')) forgetAnswers()
      return response
    } finally {
      if (changing) forgetAnswers()
    }
  }
}

'use client'

/*
 * What a page's API answers were, so a page opens with its content instead of asking for it after it has opened.
 *
 * Two sources, one hook (`useFirstAnswer`):
 * - The page brings them. The server page runs the route's own GET handler for this member (lib/page-answers.server.tsx) and hands
 *   the same JSON over with the page, so the first render already has it and no second request is made. After a tap the page does not wait
 *   for them: it opens at once and they follow in the same response. The page's components ask for their data as always, and their requests
 *   are met by the answers on their way (`onTheirWay`) instead of being sent.
 * - They were kept. An answer read earlier is shown at once when its page is opened again or returned to, and is always read again
 *   behind it, so what other members changed meanwhile replaces it. This tab's memory keeps them; the ones that may stay on the device
 *   (lib/kept/policy.ts) are there again after the application was closed.
 *
 * The rules that keep this private and correct:
 * - On the device only what lib/kept/policy.ts names: no money, no other member's page, nothing of an administrator. Never in the service
 *   worker, never on the server. It is shown only inside a page the server made for this member.
 * - One member's. A page made for another member, a request answered 401 and signing out all empty it (`forgetAnswers`).
 * - Never older than the member's own last change: anything sent to the server that is not a plain read empties it, when it is sent
 *   and again when it is answered, and an answer that was under way at that moment is not kept. Only what a change cannot have touched
 *   stays (`UNTOUCHED`).
 * - Off until the layout or a page turns it on, so a component on its own simply reads its data as it always did.
 */

import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { DEMO_UI } from '@/lib/demo/presentation'
import { useIsClient } from '@/lib/hooks/browser-state'
import { keptPolicy, type KeptGroup } from '@/lib/kept/policy'
import { dropKept, onKeptEnded, openKept, putKept, touchKept } from '@/lib/kept/store'
import { anotherMemberHere, memberHeld, pageIsCurrent, pageMember, sessionEnded } from '@/lib/member-session'
import { OTHER_MEMBER_HEADER, PAGE_MEMBER_HEADER } from '@/lib/page-member'
import { HELD_HEADER } from '@/lib/account-state'
import { noteServerTime } from '@/lib/server-clock'

/** Answers a page was given, by the address the browser would have asked, as the JSON text the route answered with. */
export type PageAnswerTexts = Readonly<Record<string, string>>
/** An answer still being read when its page was sent: null when it could not be read. `more`: what is read once this one is known. */
export interface LaterAnswer { text: string; more?: LaterAnswers }
export type LaterAnswers = Readonly<Record<string, Promise<LaterAnswer | null>>>
interface Given { member: string; at: number; answers: PageAnswerTexts; /** Asked for by a phone. */ phone: boolean; /** Opened inside the running application, so nothing of it was drawn by the server. */ tapped?: boolean }
export interface FirstAnswer<T> {
  data: T
  /** It came with this page just now: nothing needs to be read. Otherwise it is shown while it is read again. */
  current: boolean
}

/** A page that took longer than this to arrive, or a device whose clock is wrong, reads its data again behind what it shows. */
const CURRENT_MS = 15_000
/** In memory: what must be right at this minute (a festival's days, presales, attendance) only for a moment, a page's own lists for longer. */
const KEPT_MS = 10 * 60_000
const LISTS_MS = 4 * 60 * 60_000
const LISTS = [/^\/api\/(?:costs\/shows|my-shows)\?/, /^\/api\/profile(?:\/expense-visibility)?$/, /^\/api\/merch(?:\/stats)?$/]
const MAX_KEPT = 300
/** Methods that change nothing, by definition. A Vercel Preview's own toolbar sends OPTIONS and HEAD to the page on screen. */
const SAFE = new Set(['GET', 'HEAD', 'OPTIONS'])
/** Sent by the app on its own and changing nothing a kept answer holds. */
const HARMLESS = [/^\/api\/badges\/evaluate$/, /^\/api\/notifications(?:\/|$)/, /^\/_vercel\//]
/** What a change cannot have touched, of the answers that stay on the device; everything else goes with it. */
const UNTOUCHED: ReadonlyArray<[RegExp, 'all' | readonly KeptGroup[]]> = [
  [/^\/api\/profile\/(?:preferences|introduction|account-checklist|features)$/, 'all'],
  [/^\/api\/(?:explore|calendar)\//, 'all'],
  [/^\/api\/(?:rsvp|costs|merch|goals|bucket-list|companion)(?:\/|$)/, ['music']],
  [/^\/api\/shows\/[^/]+\/(?:arrival|attendance|companion|costs|guests|ticket)(?:\/|$)/, ['music']],
  // A stub or a festival is no show and no attendance: only the line on the Profile page counts them.
  [/^\/api\/studio(?:\/|$)/, ['lists', 'show', 'series', 'artist', 'venue', 'music', 'badges', 'goals', 'bucket-list', 'recap']],
  // A medal has been looked at: only which ones are new is another answer now.
  [/^\/api\/badges\/reveals$/, ['lists', 'show', 'series', 'artist', 'venue', 'music', 'goals', 'bucket-list', 'recap']],
]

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

/** Drops every answer this tab holds. The device's go with the session that ended (lib/kept/store.ts). */
export function forgetAnswers() {
  changes += 1
  kept.clear()
  onTheirWay.clear()
  old.clear()
  forgetUnconfirmed()
}

/** The member changed something: what it may have touched goes, here and on the device. */
function forgetChanged(pathname: string) {
  const untouched = UNTOUCHED.find(([path]) => path.test(pathname))?.[1] ?? []
  const stays = (url: string) => {
    const group = keptPolicy(url)?.group
    return group !== undefined && (untouched === 'all' || untouched.includes(group))
  }
  changes += 1
  onTheirWay.clear()
  for (const url of [...kept.keys()]) if (!stays(url)) kept.delete(url)
  // By kind of page, not by what this tab remembers: another tab may have saved what this one never read.
  if (account && untouched !== 'all') void dropKept(account, untouched.length > 0 ? (url) => !stays(url) : 'all')
}

const changeListeners = new Set<(pathname: string) => void>()
/** Told the address of every change once it has been answered: for what is kept elsewhere in this tab's memory (lib/journal/shelf.ts). */
export function onChange(listener: (pathname: string) => void): () => void {
  changeListeners.add(listener)
  return () => { changeListeners.delete(listener) }
}

/** How often something was changed: a page drawn under an earlier number may show what is no longer so. */
export const changesSoFar = () => changes

/** The device's answers for this member are being, or have been, read into `kept`. Not any more once saving has ended. */
let opening = false
/** They are read within this time: a member who opens the application and taps at once is shown them too. */
const READ_DEVICE_MS = 300
let hearing = false

function useAccount(id: string | null) {
  useEffect(() => {
    if (id !== account) { forgetAnswers(); opening = false }
    const before = account
    account = id
    if (!id) return
    watchRequests()
    // Again for the same member only after saving ended (turned off and on, a copy too old): a page made for them opens it anew.
    if (DEMO_UI || (before === id && opening)) return
    if (!hearing) { hearing = true; onKeptEnded(() => { forgetAnswers(); opening = false }) }
    const readDevice = () => {
      if (account !== id || opening) return
      opening = true
      void openKept(id).then((answers) => {
        if (account !== id) return
        // What this tab has read since is newer, so it goes last.
        const read = [...kept]
        kept.clear()
        for (const [url, answer] of [...answers, ...read]) kept.set(url, answer)
        // The page that opened the application was handed over before the store was open: it is saved now.
        for (const [url, { text }] of read) putKept(id, url, text)
      })
    }
    whenIdle(readDevice, READ_DEVICE_MS)
    document.addEventListener('pointerdown', readDevice, { capture: true, once: true }) // sooner, when a finger lands first
  }, [id])
}

/** Once the page has its first moments behind it. Safari has no idle callback. */
export function whenIdle(work: () => void, timeout = 1500) {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(work, { timeout })
  else setTimeout(work, 200)
}

/** In the root layout: whose answers this tab may keep. */
export function AnswerMemory({ account: id }: { account: string | null }) {
  useAccount(id)
  return null
}

/** Around a page's content: the answers it was given (lib/page-answers.server.tsx), and those that follow it. */
export function PageAnswersProvider({ member, at, answers, phone, tapped, later, children }: Given & { later?: LaterAnswers; children: ReactNode }) {
  // Before the components inside ask for anything, which they do as soon as they are on screen.
  useState(() => { if (later) expectAnswers(member, later) })
  useAccount(member)
  useEffect(() => {
    if (shown.has(answers)) return
    shown.add(answers)
    for (const [url, text] of Object.entries(answers)) keep(url, text)
  }, [answers])
  return <GivenContext value={{ member, at, answers, phone, tapped }}>{children}</GivenContext>
}

function keep(url: string, text: string) {
  kept.delete(url)
  kept.set(url, { text, at: Date.now() })
  if (account) putKept(account, url, text)
  if (kept.size > MAX_KEPT) kept.delete(kept.keys().next().value!)
}

/** The same address however often it is asked: some requests carry a number (`v`) that only tells them apart. */
function askedFor({ pathname, search }: URL): string {
  if (!search) return pathname
  const kept = search.slice(1).split('&').filter((part) => !part.startsWith('v=')).join('&')
  return kept ? `${pathname}?${kept}` : pathname
}

/** Notes the answers that follow a page. Not on the server, not for another account than this tab's, and once for each page. */
export function expectAnswers(member: string, later: LaterAnswers) {
  if (typeof window === 'undefined' || member !== account || shown.has(later)) return
  shown.add(later)
  for (const [url, coming] of Object.entries(later)) {
    // What React hands over with a page can be waited for but is not a full promise (its `then` returns nothing); this one is.
    const answer = new Promise<LaterAnswer | null>((resolve) => { coming.then(resolve, () => resolve(null)) })
    onTheirWay.set(url, answer)
    const over = () => { if (onTheirWay.get(url) === answer) onTheirWay.delete(url) }
    void answer.then((read) => {
      if (onTheirWay.get(url) !== answer) return // something was changed meanwhile
      if (read?.more) expectAnswers(member, read.more)
      setTimeout(over, read ? JUST_ARRIVED_MS : 0)
    })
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
    const read = await Promise.race([answer, aborted])
    // Not read, or something was changed while it was on its way: asked for again.
    if (!read || onTheirWay.get(askedFor(url)) !== answer) return null
    return new Response(read.text, { status: 200, headers: { 'Content-Type': 'application/json' } })
  } finally {
    signal?.removeEventListener('abort', stop)
  }
}

/** The answer last had for an address, in this tab or on this device, or null. */
export function keptAnswer<T>(url: string): T | null {
  const answer = kept.get(url)
  if (!answer) return null
  const keepMs = keptPolicy(url)?.keepMs ?? (LISTS.some((list) => list.test(url)) ? LISTS_MS : KEPT_MS)
  if (Date.now() - answer.at >= keepMs) return null
  if (account) touchKept(account, url)
  if (Date.now() - answer.at > KEPT_MS) old.set(url, answer.at)
  return JSON.parse(answer.text) as T
}

/** Older answers that were shown and have not been read again yet, by address, with their age; and those whose reading failed. */
const old = new Map<string, number>()
const unconfirmed = new Map<string, number>()
const watchers = new Set<() => void>()

/** The answer to a request behind an older one that is on screen: it has been replaced, or it stays and the page has to say how old it is. */
function confirmed(url: string, read: boolean) {
  const at = old.get(url)
  if (at === undefined) return
  if (read) { old.delete(url); unconfirmed.delete(url) } else unconfirmed.set(url, at)
  watchers.forEach((notify) => notify())
}

/** Since when what is on screen has not been confirmed, because reading it again failed; null when it is current. */
export function useUnconfirmedSince(): number | null {
  return useSyncExternalStore(
    (notify) => { watchers.add(notify); return () => { watchers.delete(notify) } },
    () => (unconfirmed.size > 0 ? Math.min(...unconfirmed.values()) : null),
    () => null,
  )
}

/** Another page is on screen: what the last one could not read says nothing about it. */
export function forgetUnconfirmed() {
  if (unconfirmed.size === 0) return
  unconfirmed.clear()
  watchers.forEach((notify) => notify())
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

/** The member a page was made for; null where it brought no answers. */
export function usePageMember(): string | null {
  return useContext(GivenContext)?.member ?? null
}

/** When the server drew the page around this component; null where it brought no answers. The same on the server and in the browser. */
export function useDrawnAt(): number | null {
  return useContext(GivenContext)?.at ?? null
}

function firstAnswer<T>(given: Given | null, url: string): FirstAnswer<T> | null {
  if (given && !shown.has(given.answers)) {
    const text = given.answers[url]
    if (text !== undefined) return { data: JSON.parse(text) as T, current: Math.abs(Date.now() - given.at) < CURRENT_MS }
    // The server drew this page without that answer, so the browser takes it over without it as well.
    if (!given.tapped) return null
  }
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

/** Asked about every page the router fetches (lib/tabs-ahead.ts): what to add to the request, and what to do when it has been answered. */
type PageRequests = (url: URL, init: RequestInit | undefined) => { headers?: Record<string, string>; answered: () => void } | null
let pageRequests: PageRequests | null = null
export function onPageRequest(ask: PageRequests) { pageRequests = ask }

/** No longer there, or no longer this member's to see: what was kept of it goes at once, here and on the device, so it is never shown again. */
const GONE = new Set([403, 404, 410])
function forgetRefused(url: string) {
  kept.delete(url)
  if (account) void dropKept(account, [url])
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
    // Another member may be signed in here by now, or nobody: this page is about to go, and asks for and sends nothing more.
    if (!pageIsCurrent()) return Response.json({ error: 'Unauthorized' }, { status: 401 })
    const method = (init?.method ?? request?.method ?? 'GET').toUpperCase()
    const changing = !SAFE.has(method) && !HARMLESS.some((path) => path.test(pathname))
    if (changing) forgetChanged(pathname)
    if (method === 'GET' && onTheirWay.size > 0) {
      const answer = await arriving(url, init?.signal ?? request?.signal)
      if (answer) { confirmed(askedFor(url), true); return answer }
    }
    const page = method === 'GET' && !request && url.searchParams.has('_rsc') ? pageRequests?.(url, init) ?? null : null
    try {
      const headers = new Headers(init?.headers ?? request?.headers)
      for (const [name, value] of Object.entries(page?.headers ?? {})) headers.set(name, value)
      const member = pageMember() ?? account
      if (member) headers.set(PAGE_MEMBER_HEADER, member)
      const response = await send.call(window, input, { ...init, headers })
      if (pathname.startsWith('/api/')) noteServerTime(response)
      if (response.headers.has(OTHER_MEMBER_HEADER)) { forgetAnswers(); anotherMemberHere() }
      if (response.status === 401 && pathname.startsWith('/api/')) { forgetAnswers(); void dropKept(null); sessionEnded() }
      if (response.headers.has(HELD_HEADER)) { forgetAnswers(); void dropKept(null); memberHeld(response.headers.get(HELD_HEADER)) }
      if (response.ok) page?.answered()
      // A refusal (401, 403, 404) is an answer: the page shows it in place of what was kept.
      if (method === 'GET' && GONE.has(response.status)) forgetRefused(askedFor(url))
      if (method === 'GET') confirmed(askedFor(url), response.status < 500)
      return response
    } catch (error) {
      if (method === 'GET' && !(init?.signal ?? request?.signal)?.aborted) confirmed(askedFor(url), false)
      throw error
    } finally {
      if (changing) { forgetChanged(pathname); changeListeners.forEach((tell) => tell(pathname)) }
    }
  }
}

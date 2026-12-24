'use client'

import { expectAnswers, onPageRequest, whenIdle, type LaterAnswer, type LaterAnswers } from '@/lib/page-answers'
import { FRAME_HEADER, isTabPage, TAB_PAGES, tabAnswersUrl, tabAnswerUrls, type TabPage } from '@/lib/tab-answers'

/*
 * The pages behind the tabs are ready before they are opened. In a quiet moment the router fetches their frames (code and layout, no data:
 * the server reads nothing for them), so a tab changes the page at once, with what this device already holds. What the page needs is
 * asked for when the finger lands on the tab, in one request (app/api/page-answers), and meets the page's own requests.
 *
 * Nothing here decides what a member may see: a frame holds no data, and every answer comes from its own route. If any of it does not
 * happen (no connection, a frame that is gone), the tab is an ordinary link.
 */

/** A little less than the pages' own `unstable_dynamicStaleTime`: the router must still have a frame that is counted on here. */
const FRAME_MS = 28 * 60_000
/** Frames are fetched after the page on screen has settled. */
const SETTLE_MS = 1_000
/** The finger lands and lifts: one request for both. */
const SAME_PRESS_MS = 1_500

interface Router { prefetch: (href: string, options: never) => void }
/** The router's option for a whole page is not in its public type. */
const WHOLE = { kind: 'full' } as never

let router: Router | null = null
let timer: ReturnType<typeof setTimeout> | undefined
const wanted = new Set<TabPage>()
/** Until when the router has a page's frame. */
const ready = new Map<TabPage, number>()
const pressed = new Map<TabPage, number>()

const isReady = (page: TabPage, margin = 0) => (ready.get(page) ?? 0) > Date.now() + margin
const savesData = () => (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true

/** Call it when a page has opened: the frames that are missing or about to expire are fetched once it has settled. Returns what ends it. */
export function keepTabsReady(from: Router) {
  router = from
  onPageRequest(pageRequested)
  soon()
  return () => { clearTimeout(timer); router = null }
}

function soon() {
  clearTimeout(timer)
  timer = setTimeout(() => whenIdle(fetchFrames, 3_000), SETTLE_MS)
}

function fetchFrames() {
  if (!router || document.visibilityState !== 'visible' || !navigator.onLine || savesData()) return
  for (const page of TAB_PAGES) {
    if (page === window.location.pathname || isReady(page, 5 * 60_000)) continue
    wanted.add(page)
    router.prefetch(page, WHOLE)
  }
}

/** Every page the router fetches passes here: a frame is asked for as such, and a page that has arrived is one the router now has. */
function pageRequested(url: URL, init: RequestInit | undefined) {
  if (url.pathname === window.location.pathname) {
    // The page on screen is read again, and with that the router drops everything it had.
    ready.clear()
    soon()
    return null
  }
  const others = [...url.searchParams.keys()].some((name) => name !== '_rsc')
  if (others || !isTabPage(url.pathname) || new Headers(init?.headers).has('next-router-prefetch')) return null
  const page = url.pathname
  return {
    headers: wanted.delete(page) ? { [FRAME_HEADER]: '1' } : undefined,
    answered: () => { ready.set(page, Date.now() + FRAME_MS) },
  }
}

/** A tab is pressed. Its page's data is asked for now if the frame is here; otherwise the whole page is, as soon as the finger lands. */
export function pressTab(href: string, member: string | null, wide: boolean) {
  if (!isTabPage(href) || !member || !isReady(href)) {
    router?.prefetch(href, WHOLE)
    return
  }
  if (Date.now() - (pressed.get(href) ?? 0) < SAME_PRESS_MS) return
  pressed.set(href, Date.now())
  expectAnswers(member, askForAnswers(href, !wide))
}

/** One request for all of a page's answers. Each is null when it does not come, and the page then asks for it itself. */
function askForAnswers(page: TabPage, sections: boolean): LaterAnswers {
  const give = new Map<string, (answer: LaterAnswer | null) => void>()
  const answers = Object.fromEntries(tabAnswerUrls(page, sections).map((url) =>
    [url, new Promise<LaterAnswer | null>((resolve) => { give.set(url, resolve) })]))
  void readLines(tabAnswersUrl(page, sections), (line) => {
    const [url, text] = JSON.parse(line) as [string, string]
    give.get(url)?.({ text })
  }).catch(() => {}).finally(() => { for (const resolve of give.values()) resolve(null) })
  return answers
}

async function readLines(url: string, onLine: (line: string) => void) {
  const response = await fetch(url)
  if (!response.ok || !response.body) return
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let rest = ''
  for (;;) {
    const { done, value } = await reader.read()
    rest += done ? decoder.decode() : decoder.decode(value, { stream: true })
    const lines = rest.split('\n')
    rest = lines.pop()!
    lines.forEach(onLine)
    if (done) return
  }
}

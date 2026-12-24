'use client'

import { expectAnswers, onPageRequest, whenIdle, type LaterAnswer, type LaterAnswers } from '@/lib/page-answers'
import { TABS_QUERY } from '@/lib/profile-overview'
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
const asked = new Map<TabPage, number>()

const isReady = (page: TabPage, margin = 0) => (ready.get(page) ?? 0) > Date.now() + margin
const savesData = () => (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true

/** Call it when a page has opened: the frames that are missing or about to expire are fetched once it has settled. Returns what ends it. */
export function keepTabsReady(from: Router, member: string) {
  router = from
  onPageRequest(pageRequested)
  soon()
  // Before the link's own handler, so what the page will ask for is already on its way when it appears.
  const down = (event: Event) => pressed(event, member, true)
  const click = (event: Event) => pressed(event, member, false)
  document.addEventListener('pointerdown', down, true)
  document.addEventListener('click', click, true)
  return () => {
    clearTimeout(timer)
    router = null
    document.removeEventListener('pointerdown', down, true)
    document.removeEventListener('click', click, true)
  }
}

/**
 * A link to a tab's page is chosen. In the navigation it counts from the moment the finger lands: nothing else starts there. In a page a
 * touch is as often the beginning of a scroll, so only the finished tap counts.
 */
function pressed(event: Event, member: string, landing: boolean) {
  const link = (event.target as Element | null)?.closest?.('a[href]')
  const href = link?.getAttribute('href')
  if (!link || !href || href === window.location.pathname) return
  const navigation = link.closest('[data-slot="app-navigation"]') !== null
  if (landing && !navigation) return
  if (isTabPage(href) && isReady(href)) askAhead(href, member)
  // Without its frame the whole page is asked for, as soon as the finger lands. A finished tap does that by itself.
  else if (landing) router?.prefetch(href, WHOLE)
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

function askAhead(page: TabPage, member: string) {
  if (Date.now() - (asked.get(page) ?? 0) < SAME_PRESS_MS) return
  asked.set(page, Date.now())
  expectAnswers(member, askForAnswers(page, !window.matchMedia(TABS_QUERY).matches))
}

/** One request for all of a page's answers. Each is null when it does not come, and the page then asks for it itself. */
function askForAnswers(page: TabPage, sections: boolean): LaterAnswers {
  const give = new Map<string, (answer: LaterAnswer | null) => void>()
  const answers = Object.fromEntries(tabAnswerUrls(page, sections).map((url) =>
    [url, new Promise<LaterAnswer | null>((resolve) => { give.set(url, resolve) })]))
  let url: string | null = null
  void readLines(tabAnswersUrl(page, sections), (line) => {
    if (url === null) { url = line; return }
    give.get(url)?.({ text: line })
    url = null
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

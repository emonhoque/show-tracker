'use client'

import { deviceDatabase, request } from '@/lib/offline/database'
import { offlineEnvironment } from '@/lib/offline/environment'
import { readOfflinePaused } from '@/lib/offline/store'
import { allowPictures, forgetPictures } from '@/lib/kept/pictures'
import { KEPT_MAX_AGE_MS, keptPolicy, keptText } from '@/lib/kept/policy'

/*
 * The answers of the pages a member opened, kept on this device (IndexedDB), so that the application opened again tomorrow shows them
 * at once while it reads them again. What may be here, and the three clocks behind it, is lib/kept/policy.ts. lib/page-answers.tsx is
 * the only reader: inside a page the server rendered for this member, never on the offline page.
 *
 * A database of its own beside the offline copy's (lib/offline/store.ts), with the same helper and the same rules. Not a new store
 * inside that one: a newer version of a database cannot be opened by an older build, so a tab left open over a deployment, the older
 * offline page or a rolled-back deployment could neither read the saved shows nor delete them when the member signs out.
 *
 *   'state'    'owner': whose answers these are ({ member, environment, build }); 'epoch': a counter raised by every end of a session
 *   'entries'  address -> when it was read, when it was last used, its size; small, so noting a use does not write the answer again
 *   'texts'    address -> the JSON
 *
 * One member at a time. A page notes the counter when it opens the store and every write checks owner and counter in its own transaction:
 * a write that was under way when the member signed out, here or in another tab, never lands. No tokens and no credentials are here.
 * Storage the browser refuses leaves the application as it was without it: nothing here throws, and nothing waits longer than a moment.
 */

const DATABASE = 'show-tracker-kept'
/** Tells the other tabs that the session ended. */
const CHANNEL = 'show-tracker-kept'
/** Raise it when what is stored changes its form. The build is part of the tag as well: an answer another build kept may lack what this one draws. */
const FORM = 1
export const MAX_ENTRIES = 250
/** In characters of JSON. All of it is read when the application opens, so it is bounded by that, not by the device's space. */
export const MAX_CHARACTERS = 12_000_000
const MAX_ENTRY_CHARACTERS = 2_000_000
/** Opening waits no longer: a browser whose storage does not answer (a known Safari fault at launch) must not hold up the first tap. */
const PATIENCE_MS = 700
/** A use is noted again only after this long. */
const TOUCH_MS = 60 * 60_000
const FLUSH_MS = 400

interface Owner { member: string; environment: string; build: string }
interface Entry { at: number; used: number; size: number }
export type KeptAnswers = ReadonlyMap<string, { text: string; at: number }>
/** `held`: what the device holds, as far as this page knows; `at` tells whether another tab has written the address since. */
interface Session { member: string; epoch: number; held: Map<string, { text: string; at: number; used: number }> }
interface Opening { member: string; answers: Promise<KeptAnswers>; /** Dropped while it was being read. */ dropped: Gone[]; settled: boolean }
/** Which addresses a change made old: all of them, these, or the ones a rule names (whether or not this page knows of them). */
export type Gone = 'all' | readonly string[] | ((url: string) => boolean)
const isGone = (gone: Gone, url: string) => gone === 'all' || (typeof gone === 'function' ? gone(url) : gone.includes(url))
/** Without a text: the address was only used again. */
interface Change { text: string | null; at: number }

const STORES = ['state', 'entries', 'texts'] as const
const database = deviceDatabase(DATABASE, 1, STORES)
const NOTHING: KeptAnswers = new Map()

let session: Session | null = null
let opening: Opening | null = null
let waiting = new Map<string, Change>()
let timer: ReturnType<typeof setTimeout> | undefined
let listening = false
let channel: BroadcastChannel | null = null
const endListeners = new Set<() => void>()

const buildTag = () => `${FORM}:${process.env.NEXT_PUBLIC_BUILD_TAG ?? ''}`
const ownerOf = (member: string): Owner => ({ member, environment: offlineEnvironment(), build: buildTag() })
const isOwner = (value: unknown, owner: Owner) => {
  const found = value as Partial<Owner> | undefined
  return found?.member === owner.member && found.environment === owner.environment && found.build === owner.build
}
const count = (value: unknown) => (typeof value === 'number' ? value : 0)
const isEntry = (value: unknown): value is Entry => {
  const entry = value as Partial<Entry> | null
  return typeof entry === 'object' && entry !== null && [entry.at, entry.used, entry.size].every(Number.isFinite)
}

/** Kept long enough, or from a clock that has since been set back: it goes. */
function expired(url: string, entry: Entry, now: number): boolean {
  const policy = keptPolicy(url)
  return !policy || now - entry.used > policy.keepMs || now - entry.at > KEPT_MAX_AGE_MS || entry.at > now + 60_000 || entry.used > now + 60_000
}

/** The addresses that have to go so that the rest is within the limits, least recently used first. */
export function beyondLimits(entries: ReadonlyMap<string, Entry>, maxEntries = MAX_ENTRIES, maxCharacters = MAX_CHARACTERS): string[] {
  let size = 0
  let number = 0
  return [...entries].sort(([, a], [, b]) => b.used - a.used).filter(([, entry]) => {
    if (number + 1 > maxEntries || size + entry.size > maxCharacters) return true
    number += 1
    size += entry.size
    return false
  }).map(([url]) => url)
}

type Stores = (name: string) => IDBObjectStore

async function readAll(store: Stores) {
  const [owner, epoch, urls, entries, textUrls, texts] = await Promise.all([
    request<unknown>(store('state').get('owner')), request<unknown>(store('state').get('epoch')),
    request(store('entries').getAllKeys()), request<unknown[]>(store('entries').getAll()),
    request(store('texts').getAllKeys()), request<unknown[]>(store('texts').getAll()),
  ])
  return {
    owner, epoch: count(epoch),
    entries: new Map(urls.map((url, index) => [String(url), entries[index]])),
    texts: new Map(textUrls.map((url, index) => [String(url), texts[index]])),
  }
}

async function claim(store: Stores, owner: Owner | null) {
  store('entries').clear()
  store('texts').clear()
  if (owner) await request(store('state').put(owner, 'owner'))
  else await request(store('state').delete('owner'))
}

async function read(member: string, current: Opening): Promise<KeptAnswers> {
  const owner = ownerOf(member)
  const [paused, stored] = await Promise.all([readOfflinePaused(), database.run(STORES, 'readonly', readAll)])
  if (opening !== current) return NOTHING
  // Saving is turned off on this device (Settings, Offline): nothing is kept, and what was is gone.
  if (paused) {
    void allowPictures(false).then(forgetPictures) // turned off before the worker kept any
    if (stored.owner !== undefined) await database.run(STORES, 'readwrite', (store) => claim(store, null))
    return NOTHING
  }
  if (!isOwner(stored.owner, owner)) {
    // Another member's, another database's or another build's: deleted before anything of this member is written.
    const before = (stored.owner as Partial<Owner> | undefined)?.member
    // Which pictures are kept says what the member before looked at (a sign-out that did not finish on this device).
    if (before && before !== member) await forgetPictures()
    const epoch = await database.run(STORES, 'readwrite', async (store) => {
      const now = count(await request<unknown>(store('state').get('epoch')))
      await claim(store, owner)
      return now
    })
    if (opening === current) session = { member, epoch, held: new Map() }
    return NOTHING
  }
  const now = Date.now()
  const held: Session['held'] = new Map()
  const gone = new Set<string>()
  for (const [url, entry] of stored.entries) {
    const text = stored.texts.get(url)
    if (typeof text !== 'string' || !isEntry(entry) || expired(url, entry, now)) gone.add(url)
    else held.set(url, { text, at: entry.at, used: entry.used })
  }
  for (const url of stored.texts.keys()) if (!held.has(url)) gone.add(url)
  for (const url of held.keys()) if (current.dropped.some((dropped) => isGone(dropped, url))) held.delete(url)
  session = { member, epoch: stored.epoch, held }
  if (gone.size) void remove(member, [...gone])
  return shown(held)
}

const shown = (held: Session['held']): KeptAnswers => new Map([...held].map(([url, { text, at }]) => [url, { text, at }]))

/**
 * Everything of this member that is fresh enough to be shown, by address, and from now on `putKept` keeps more. What belongs to another
 * member, another database or another build, and what has expired, is deleted. Asked again for the same member it gives what is kept by then.
 */
export function openKept(member: string): Promise<KeptAnswers> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(NOTHING)
  if (opening?.member === member) return session ? Promise.resolve(shown(session.held)) : opening.answers
  end()
  listen()
  const current: Opening = { member, answers: Promise.resolve(NOTHING), dropped: [], settled: false }
  opening = current
  const reading = read(member, current).catch(() => NOTHING).finally(() => {
    current.settled = true
    if (opening !== current) return
    if (!session) waiting.clear() // nothing is kept on this device
    else if (waiting.size) later()
  })
  let patience: ReturnType<typeof setTimeout> | undefined
  current.answers = Promise.race([reading, new Promise<KeptAnswers>((resolve) => { patience = setTimeout(resolve, PATIENCE_MS, NOTHING) })])
    .finally(() => clearTimeout(patience))
  return current.answers
}

/** Keeps an answer, if its address may be kept. Written a moment later, together with what else arrived. */
export function putKept(member: string, url: string, text: string): void {
  if (opening?.member !== member || (opening.settled && !session) || text.length > MAX_ENTRY_CHARACTERS || !keptPolicy(url)) return
  const kept = keptText(text)
  if (kept === null) return
  waiting.set(url, { text: kept, at: Date.now() })
  later()
}

/** Notes that a kept answer was shown, so it stays longer. */
export function touchKept(member: string, url: string): void {
  if (session?.member !== member || waiting.has(url)) return
  const held = session.held.get(url)
  if (!held || Date.now() - held.used < TOUCH_MS) return
  waiting.set(url, { text: null, at: held.at })
  later()
}

/**
 * Deletes kept answers. `member` null: the session is over (signed out, a 401, another member): everything goes, in every tab, and nothing
 * is kept until `openKept` is called again. With a member: only what a change of theirs made old, on the device also where another tab
 * saved it; keeping goes on. An answer waiting to be written goes with it.
 */
export async function dropKept(member: string | null, urls: Gone = 'all'): Promise<void> {
  if (member !== null) {
    if (opening?.member === member) {
      opening.dropped.push(urls)
      for (const held of [waiting, session?.held]) for (const url of [...held?.keys() ?? []]) if (isGone(urls, url)) held!.delete(url)
    }
    return typeof indexedDB === 'undefined' ? undefined : remove(member, urls)
  }
  end()
  for (const listener of endListeners) listener()
  const pictures = forgetPictures()
  if (typeof indexedDB === 'undefined') return pictures
  try {
    await database.run(STORES, 'readwrite', async (store) => {
      const epoch = count(await request<unknown>(store('state').get('epoch')))
      store('state').put(epoch + 1, 'epoch')
      await claim(store, null)
    })
  } catch {
    // Storage is unavailable, so there is nothing stored to delete.
  }
  await pictures
  announceEnd()
}

/** Calls `listener` when the session ended here or in another tab, so what the page itself remembers can go too. */
export function onKeptEnded(listener: () => void): () => void {
  endListeners.add(listener)
  listen()
  return () => { endListeners.delete(listener) }
}

/** This page keeps nothing more, and forgets what it was about to write. */
function end() {
  session = null
  opening = null
  waiting = new Map()
  clearTimeout(timer)
  timer = undefined
}

async function remove(member: string, urls: Gone) {
  try {
    await database.run(STORES, 'readwrite', async (store) => {
      if (!isOwner(await request<unknown>(store('state').get('owner')), ownerOf(member))) return
      for (const name of ['entries', 'texts']) {
        if (urls === 'all') store(name).clear()
        else {
          const found = typeof urls === 'function' ? (await request(store(name).getAllKeys())).map(String).filter(urls) : urls
          for (const url of found) store(name).delete(url)
        }
      }
    })
  } catch {
    // What could not be deleted is old at the next opening, or replaced by the next answer.
  }
}

/** Writes in idle time, and at once when the application leaves the screen: iOS may end it there without another word. */
function later() {
  timer ??= setTimeout(() => {
    if (typeof requestIdleCallback === 'function') requestIdleCallback(() => void flush(), { timeout: 2000 })
    else void flush()
  }, FLUSH_MS)
}

function listen() {
  if (listening || typeof window === 'undefined') return
  listening = true
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') void flush() })
  window.addEventListener('pagehide', () => void flush())
  try {
    channel = new BroadcastChannel(CHANNEL)
    channel.onmessage = (event: MessageEvent<{ type?: string }>) => {
      if (event.data?.type !== 'ended') return
      end()
      for (const listener of endListeners) listener()
    }
  } catch {
    // Older browsers: the counter still refuses every later write of this tab.
  }
}

function announceEnd() {
  listen()
  try { channel?.postMessage({ type: 'ended' }) } catch { /* as above */ }
}

/** Writes what is waiting, in one transaction. */
async function flush(): Promise<void> {
  clearTimeout(timer)
  timer = undefined
  const current = session
  if (!current || waiting.size === 0) return // while the store is being opened it waits; `openKept` calls again
  const changes = waiting
  waiting = new Map()
  try {
    await write(current, changes)
  } catch (error) {
    if (!(error instanceof DOMException) || error.name !== 'QuotaExceededError') return
    // The device is full: the older half makes room, and if that is not enough these answers are simply not kept.
    try {
      await write(current, new Map(), MAX_ENTRIES / 2, MAX_CHARACTERS / 4)
      await write(current, changes, MAX_ENTRIES / 2, MAX_CHARACTERS / 4)
    } catch {
      // Not kept.
    }
  }
}

async function write(current: Session, changes: ReadonlyMap<string, Change>, maxEntries = MAX_ENTRIES, maxCharacters = MAX_CHARACTERS) {
  const now = Date.now()
  const written: Session['held'] = new Map()
  const outcome = await database.run(STORES, 'readwrite', async (store) => {
    const [owner, epoch, urls, stored] = await Promise.all([
      request<unknown>(store('state').get('owner')), request<unknown>(store('state').get('epoch')),
      request(store('entries').getAllKeys()), request<unknown[]>(store('entries').getAll()),
    ])
    // Signed out, or the store was taken over, since this page opened it.
    if (count(epoch) !== current.epoch || !isOwner(owner, ownerOf(current.member))) return null
    const entries = new Map(urls.flatMap((url, index) => (isEntry(stored[index]) ? [[String(url), stored[index]] as const] : [])))
    const texts = new Map<string, string>()
    for (const [url, change] of changes) {
      const known = current.held.get(url)
      const same = known !== undefined && entries.get(url)?.at === known.at
      const text = change.text ?? known?.text
      if (text === undefined || (change.text === null && !same)) continue
      if (!same || known.text !== text) texts.set(url, text)
      entries.set(url, { at: change.at, used: now, size: text.length })
      written.set(url, { text, at: change.at, used: now })
    }
    const gone = beyondLimits(entries, maxEntries, maxCharacters)
    for (const url of gone) {
      written.delete(url)
      texts.delete(url)
      store('entries').delete(url)
      store('texts').delete(url)
    }
    for (const url of written.keys()) store('entries').put(entries.get(url), url)
    for (const [url, text] of texts) store('texts').put(text, url)
    return gone
  })
  if (session !== current) return
  if (outcome === null) { end(); return }
  for (const url of outcome) current.held.delete(url)
  for (const [url, entry] of written) current.held.set(url, entry)
}

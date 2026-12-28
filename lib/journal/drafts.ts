'use client'

import { deviceDatabase, request } from '@/lib/offline/database'
import type { CardFacts, CardLayout } from './document'

/*
 * Unfinished cards, kept on this device only (IndexedDB) until they are saved: the document, the words on the back and every photo that was
 * chosen, also those the card does not use. A database of its own beside the offline copy, with the same helper.
 *
 *   'state'    'member': whose drafts these are; 'leaving': that member asked to sign out and agreed to lose them
 *   'drafts'   number of the card -> the draft
 *   'photos'   number of the photo -> its bytes, already made small. Bytes and not a Blob: Safari has lost Blobs in here.
 *
 * One member at a time. Drafts end in four ways only: the card was saved and the server confirmed it; the member discards the draft; the member
 * signs out after a warning; another member signs in on this device, who must neither see them nor learn that they existed. A session that
 * ends by itself keeps them, unseen, for the same member.
 */

const DATABASE = 'show-tracker-journal'
const database = deviceDatabase(DATABASE, 1, ['state', 'drafts', 'photos'])
/** Tells a page without opening the database that there may be drafts. */
const FLAG = 'st:journal-drafts'
/** The other windows learn that a draft changed or ended. */
const CHANNEL = 'show-tracker-journal'

export interface StoredPhoto { bytes: ArrayBuffer; w: number; h: number }

/** An attempt to save, from its first request until the server has answered it. */
export interface Saving {
  saveId: string
  /** The state of the draft it saves. */
  change: number
  previewId: string
  previewSent: boolean
}

export interface Draft {
  cardId: string
  showId: string | null
  /** Zero for a card that was never saved. */
  baseRevision: number
  facts: CardFacts
  layout: CardLayout
  notes: string
  /** Every photo of this draft, in the order they were chosen. */
  photos: string[]
  /** Those the server has. */
  sent: string[]
  /** Numbers a photo had before the server asked for a new one. */
  replaced?: string[]
  /** Chosen photos that wait for a place on the card, in order. */
  spare?: string[]
  /** Which photo is the show's poster, and where the poster is. */
  poster?: string
  posterUrl?: string
  /** Raised by every change. */
  change: number
  updatedAt: string
  /** A small JPEG for the gallery. */
  picture?: ArrayBuffer
  saving?: Saving
  /** An attempt before the last change whose answer never came. */
  earlier?: string
}

const flag = (on: boolean) => { try { if (on) localStorage.setItem(FLAG, '1'); else localStorage.removeItem(FLAG) } catch { /* a hint only */ } }
export const mayHaveDrafts = (): boolean => { try { return localStorage.getItem(FLAG) !== null } catch { return true } }
function announce() {
  try { const channel = new BroadcastChannel(CHANNEL); channel.postMessage('changed'); channel.close() } catch { /* the other window reads them when it opens */ }
}
export function onDraftsChanged(listener: () => void): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => {}
  const channel = new BroadcastChannel(CHANNEL)
  channel.onmessage = listener
  return () => channel.close()
}

/** Makes the drafts on this device this member's: those of anyone else are deleted first. Throws where the browser offers no storage. */
export async function claimDrafts(member: string): Promise<void> {
  await database.run(['state', 'drafts', 'photos'], 'readwrite', async (store) => {
    const owner = await request<unknown>(store('state').get('member'))
    if (owner === member) { await request(store('state').delete('leaving')); return }
    await Promise.all([request(store('drafts').clear()), request(store('photos').clear()), request(store('state').clear())])
    await request(store('state').put(member, 'member'))
  })
}

/** The drafts of this member, the last changed first. */
export async function readDrafts(member: string): Promise<Draft[]> {
  const drafts = await database.run(['state', 'drafts'], 'readonly', async (store) => {
    if (await request<unknown>(store('state').get('member')) !== member) return []
    return request<Draft[]>(store('drafts').getAll())
  })
  return drafts.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

/** One draft with its photos; those whose bytes are gone are missing in the map. */
export async function openDraft(member: string, cardId: string): Promise<{ draft: Draft; photos: Map<string, StoredPhoto> } | null> {
  return database.run(['state', 'drafts', 'photos'], 'readonly', async (store) => {
    if (await request<unknown>(store('state').get('member')) !== member) return null
    const draft = await request<Draft | undefined>(store('drafts').get(cardId))
    if (!draft) return null
    const photos = new Map<string, StoredPhoto>()
    for (const id of draft.photos) {
      const photo = await request<StoredPhoto | undefined>(store('photos').get(id))
      if (photo) photos.set(id, photo)
    }
    return { draft, photos }
  })
}

/**
 * Writes the draft and those of its photos that are not on the device yet, all or nothing. A photo is never deleted here: one that another
 * window added stays in the draft. Throws when the device has no room or offers no storage: what was there stays as it was. False when these
 * drafts belong to somebody else by now, or the member is signing out.
 */
export async function keepDraft(member: string, draft: Draft, photos: ReadonlyMap<string, StoredPhoto>): Promise<boolean> {
  const kept = await database.run(['state', 'drafts', 'photos'], 'readwrite', async (store) => {
    if (await request<unknown>(store('state').get('member')) !== member || await request<unknown>(store('state').get('leaving'))) return false
    const before = await request<Draft | undefined>(store('drafts').get(draft.cardId)), here = new Set((await request(store('photos').getAllKeys())).map(String))
    for (const id of draft.photos) { const photo = photos.get(id); if (photo && !here.has(id)) await request(store('photos').put(photo, id)) }
    const replaced = new Set(draft.replaced), others = (before?.photos ?? []).filter((id) => !draft.photos.includes(id))
    for (const id of others) if (replaced.has(id)) await request(store('photos').delete(id)) // the same photo is here under its new number
    await request(store('drafts').put({ ...draft, photos: [...draft.photos, ...others.filter((id) => !replaced.has(id))] }, draft.cardId))
    return true
  })
  if (kept) { flag(true); announce() }
  return kept
}

/** Deletes one draft in one step, with all its photos that no other draft has. */
export async function dropDraft(cardId: string): Promise<void> {
  const left = await database.run(['drafts', 'photos'], 'readwrite', async (store) => {
    const all = await request<Draft[]>(store('drafts').getAll()), others = all.filter((draft) => draft.cardId !== cardId), shared = new Set(others.flatMap(({ photos }) => photos))
    for (const id of all.find((draft) => draft.cardId === cardId)?.photos ?? []) if (!shared.has(id)) await request(store('photos').delete(id))
    await request(store('drafts').delete(cardId))
    return others.length
  })
  if (!left) flag(false)
  announce()
}

/** The member deletes a draft. The answer puts it back as it was, for as long as somebody holds on to it. */
export async function discardDraft(member: string, cardId: string): Promise<() => Promise<boolean>> {
  const kept = await openDraft(member, cardId)
  await dropDraft(cardId)
  return async () => (kept ? keepDraft(member, kept.draft, kept.photos) : false)
}

async function dropAll(): Promise<void> {
  await database.run(['state', 'drafts', 'photos'], 'readwrite', async (store) => {
    await Promise.all([request(store('drafts').clear()), request(store('photos').clear()), request(store('state').clear())])
  })
  flag(false)
  announce()
}

// ---- The end of a session

/** What a sign-out would delete: unfinished cards, and the photos in them. */
export async function draftsAtRisk(): Promise<{ cards: number; photos: number }> {
  if (typeof indexedDB === 'undefined' || !mayHaveDrafts()) return { cards: 0, photos: 0 }
  try {
    const drafts = await database.run(['drafts'], 'readonly', (store) => request<Draft[]>(store('drafts').getAll()))
    return { cards: drafts.length, photos: drafts.reduce((sum, { photos, poster }) => sum + photos.filter((id) => id !== poster).length, 0) }
  } catch { return { cards: 0, photos: 0 } }
}

/** The member agreed to lose their drafts by signing out. They are deleted once the server confirmed it (`endLeaving`), not before. */
export async function beginLeaving(): Promise<void> {
  if (!mayHaveDrafts()) return
  try { await database.run(['state'], 'readwrite', (store) => request(store('state').put(true, 'leaving'))) } catch { /* endLeaving still deletes them */ }
}
/** Signed out for certain: the drafts go. Or the sign-out failed: they stay. */
export async function endLeaving(signedOut: boolean): Promise<void> {
  if (!mayHaveDrafts()) return
  try {
    if (signedOut) await dropAll()
    else await database.run(['state'], 'readwrite', (store) => request(store('state').delete('leaving')))
  } catch { /* guardDrafts finishes it on the next page */ }
}

/**
 * For every page that opens. Signed out: finishes a sign-out whose page ended before it could delete the drafts; drafts of a session that ended
 * by itself stay. Signed in: asks who this is, and deletes the drafts of anybody else before this member opens the Journal.
 */
export async function guardDrafts(signedIn: boolean, whoIsThis: () => Promise<string | null>): Promise<void> {
  if (typeof indexedDB === 'undefined' || !mayHaveDrafts()) return
  try {
    if (signedIn) {
      const member = await whoIsThis()
      if (member) await claimDrafts(member)
    } else if (await database.run(['state'], 'readonly', (store) => request<unknown>(store('state').get('leaving')))) await dropAll()
  } catch { /* no storage, no drafts */ }
}

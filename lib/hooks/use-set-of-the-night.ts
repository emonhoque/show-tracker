'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { SetOfTheNightBoard } from '@/lib/set-of-the-night'

/** How the section reaches its route. The UI Kit or a test passes a stand-in. */
export type SetOfTheNightRequest = (url: string, init?: RequestInit) => Promise<Response>
export const overNetwork: SetOfTheNightRequest = (url, init) => fetch(url, init)

/** Coming back to the page reads the board again, but not one that was read this recently. */
const RECENT_MS = 10_000

interface Held { showId: string; board: SetOfTheNightBoard; /** Which read or save it came from: a later one is never replaced by an earlier one. */ turn: number }

/**
 * The board of one show, always for the lineup the page shows (FT-0391). The board and the lineup are two answers of the server, so after a
 * lineup change one of them is older for a moment:
 * - the board is older (`outdated`): its sets are of a lineup that is gone, so the caller does not show them; the new board is on its way,
 *   or `failed` when it could not be read;
 * - the page is older, because the lineup was changed in another window or by someone else: `onNewerLineup` has the page read the show again.
 *
 * It is read when the page opens, when `refresh` changes (something it depends on was saved on this page), and when the member comes back
 * to the page. A read that has begun is never thrown away for the next one: on a slow connection that would only keep the old board longer.
 */
export function useSetOfTheNight({ showId, enabled = true, lineupRevision, refresh, request = overNetwork, onNewerLineup }: {
  showId: string
  /** Only a past show with a lineup has one; nothing is read for another. */
  enabled?: boolean
  /** The lineup the page shows. Unknown: the board is taken as it comes. */
  lineupRevision?: number
  refresh?: unknown
  request?: SetOfTheNightRequest
  onNewerLineup?: () => void
}) {
  const url = `/api/shows/${showId}/set-of-the-night`
  const [held, setHeld] = useState<Held | null>(null)
  const [failed, setFailed] = useState<{ showId: string; turn: number } | null>(null)
  const turns = useRef(0)
  const asked = useRef(0)
  const page = useRef<AbortController | null>(null)

  const store = useCallback((board: SetOfTheNightBoard, turn: number) => {
    setHeld((current) => (current?.showId === showId && current.turn > turn ? current : { showId, board, turn }))
  }, [showId])

  const read = useCallback(() => {
    if (!enabled) return
    const signal = page.current?.signal
    const turn = turns.current += 1
    asked.current = Date.now()
    request(url, { cache: 'no-store', signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('load failed')
        const board = await response.json() as SetOfTheNightBoard
        if (!Array.isArray(board?.picks) || !Array.isArray(board?.choices)) throw new Error('not a board')
        if (!signal?.aborted) store(board, turn)
      })
      .catch(() => { if (!signal?.aborted) setFailed({ showId, turn }) })
  }, [url, showId, enabled, request, store])

  // Leaving the page (or for another show) ends what is still being read for it.
  useEffect(() => {
    const controller = page.current = new AbortController()
    return () => controller.abort()
  }, [url])

  useEffect(() => { read() }, [read, refresh])

  useEffect(() => {
    const back = () => {
      if (document.visibilityState === 'visible' && Date.now() - asked.current > RECENT_MS) read()
    }
    window.addEventListener('focus', back)
    document.addEventListener('visibilitychange', back)
    return () => {
      window.removeEventListener('focus', back)
      document.removeEventListener('visibilitychange', back)
    }
  }, [read])

  const board = held?.showId === showId ? held.board : null
  const revision = board?.lineupRevision ?? lineupRevision
  const newer = revision !== undefined && lineupRevision !== undefined && revision > lineupRevision ? revision : null
  // Once for each lineup: when the page cannot be read again, it is not asked for over and over.
  const told = useRef<string | null>(null)
  useEffect(() => {
    const lineup = `${showId}:${newer}`
    if (newer === null || told.current === lineup) return
    told.current = lineup
    onNewerLineup?.()
  }, [newer, showId, onNewerLineup])

  return {
    board,
    outdated: revision !== undefined && lineupRevision !== undefined && revision < lineupRevision,
    failed: failed?.showId === showId && failed.turn > (held?.showId === showId ? held.turn : 0),
    retry: useCallback(() => { setFailed(null); read() }, [read]),
    /** The board as a save answered it. */
    update: useCallback((next: SetOfTheNightBoard) => store(next, turns.current += 1), [store]),
  }
}

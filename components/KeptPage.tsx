'use client'

import { startTransition, useEffect, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { useIsClient } from '@/lib/hooks/browser-state'
import { changesSoFar } from '@/lib/page-answers'

/** A page that was drawn longer ago than this is read again behind what is shown. */
const RECENT_MS = 60_000
/** The latest of each page this tab has shown, by the time the server drew it: when that was, and how much had been changed by then. */
const shown = new Map<string, { drawnAt: string; at: number; changes: number }>()

/**
 * For a page the server draws whole and the router keeps for a while (`unstable_dynamicStaleTime`), so that opening it again shows it at
 * once. Such a page cannot tell that it is an older one, so this does: it is read again behind what is on screen, and when the member has
 * changed something since, the older one is not shown at all: `waiting` stands there until the new one has come.
 */
export function KeptPage({ page, drawnAt, waiting, children }: {
  /** Which page this is. Only the latest one of each can come back. */
  page: string
  /** The server's time, the same for every part of one page. */
  drawnAt: string
  waiting: ReactNode
  children: ReactNode
}) {
  const router = useRouter()
  const inside = useIsClient() // not yet while the browser takes over a page the server has just drawn
  const [opened] = useState(() => {
    const latest = shown.get(page)
    const before = latest?.drawnAt === drawnAt ? latest : undefined
    // Never shown, yet old: it was fetched for a touch that did not become a tap.
    const since = before ? before.at : inside ? Date.parse(drawnAt) : Date.now()
    return { drawnAt, changed: before !== undefined && before.changes !== changesSoFar(), old: Date.now() - since > RECENT_MS }
  })
  const [answered, setAnswered] = useState(false)

  useEffect(() => {
    if (!opened.changed && !opened.old) return
    // The state change is part of the same transition, so it appears together with the new page, or when there is none to be had.
    startTransition(() => { router.refresh(); setAnswered(true) })
  }, [opened, router])

  useEffect(() => {
    if (shown.get(page)?.drawnAt !== drawnAt) shown.set(page, { drawnAt, at: Date.now(), changes: changesSoFar() })
  }, [page, drawnAt])

  return opened.changed && opened.drawnAt === drawnAt && !answered ? waiting : children
}

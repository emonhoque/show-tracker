'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { unsavedExitEvent, type UnsavedExitDetail } from '@/lib/confirm-unsaved-exit'
import { isLeavingForGood, markUnsaved } from '@/lib/unsaved-work'

/**
 * Unsaved text on a page: links that leave it and the global sign-out action ask first. `stays` names the pages that keep
 * the editor mounted (the other Settings categories). beforeunload requests the browser's reload/close prompt where supported. App Router has no supported
 * cross-browser blocker for Back/Forward traversals to another route; do not manufacture history entries to trap it.
 */
export function useUnsavedGuard(unsaved: boolean, stays: (pathname: string) => boolean = () => false) {
  const router = useRouter()
  const [leaving, setLeaving] = useState<{ href: string } | { decide: (allowed: boolean) => void } | null>(null)
  const decision = useRef<((allowed: boolean) => void) | null>(null)
  const staysHere = useRef(stays)
  useEffect(() => { staysHere.current = stays })

  useEffect(() => {
    if (!unsaved) return
    const saved = markUnsaved(true) // a sign-out in another tab asks about it too
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (isLeavingForGood()) return
      event.preventDefault()
      event.returnValue = ''
    }
    const click = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      const link = (event.target as Element | null)?.closest?.('a[href]')
      if (!link || link.getAttribute('target') === '_blank' || link.hasAttribute('download')) return
      const url = new URL(link.getAttribute('href')!, window.location.href)
      if (url.origin !== window.location.origin || url.pathname === window.location.pathname || staysHere.current(url.pathname)) return
      event.preventDefault() // next/link leaves a prevented click alone
      setLeaving({ href: `${url.pathname}${url.search}${url.hash}` })
    }
    const confirmExit = (event: Event) => {
      const request = event as CustomEvent<UnsavedExitDetail>
      decision.current?.(false)
      request.detail.decision = new Promise<boolean>((decide) => {
        decision.current = decide
        setLeaving({ decide })
      })
    }
    window.addEventListener('beforeunload', beforeUnload)
    window.addEventListener('click', click, true)
    window.addEventListener(unsavedExitEvent, confirmExit)
    // Read by the unlock notification, which waits while a form has unsaved changes (MAINT-12 §10).
    document.documentElement.dataset.unsavedChanges = 'true'
    return () => {
      saved()
      delete document.documentElement.dataset.unsavedChanges
      window.removeEventListener('beforeunload', beforeUnload)
      window.removeEventListener('click', click, true)
      window.removeEventListener(unsavedExitEvent, confirmExit)
      decision.current?.(false)
      decision.current = null
    }
  }, [unsaved])

  const leave = useCallback(() => {
    setLeaving(null)
    if (!leaving) return
    if ('href' in leaving) router.push(leaving.href)
    else leaving.decide(true)
    decision.current = null
  }, [leaving, router])

  const stay = useCallback(() => {
    decision.current?.(false)
    decision.current = null
    setLeaving(null)
  }, [])

  return { pending: leaving !== null, leave, stay }
}

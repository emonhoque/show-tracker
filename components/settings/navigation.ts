'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { settingsSidebarQuery } from '@/components/settings/SettingsLayout'
import { useMediaQuery } from '@/lib/hooks/browser-state'
import { isAdministrationSection, isSettingsPath, settingsHref, settingsPath, settingsSectionFromPath, type SettingsSection } from '@/lib/settings-sections'
import { unsavedExitEvent, type UnsavedExitDetail } from '@/lib/confirm-unsaved-exit'

/** The path is authoritative. Next's nested layout keeps the workspace and editors mounted across these routes. */
export function useSettingsSection(isAdmin: boolean | null) {
  const router = useRouter()
  const pathname = usePathname()
  const sidebar = useMediaQuery(settingsSidebarQuery)
  const section = settingsSectionFromPath(pathname) ?? null

  useEffect(() => {
    if (pathname === settingsPath && window.location.hash === '#appearance') {
      router.replace(settingsHref('appearance') + window.location.search)
      return
    }
    if (isAdmin === false && (section === 'administration' || isAdministrationSection(section))) {
      router.replace(settingsPath)
    } else if (isAdmin && section === 'administration' && sidebar) {
      router.replace(settingsHref('registration') + window.location.search)
    }
  }, [pathname, section, isAdmin, sidebar, router])

  const navigate = useCallback((target: SettingsSection | null) => {
    const href = settingsHref(target)
    if (href !== pathname) router.push(href)
  }, [pathname, router])

  return { section, navigate }
}

/** The title bar's heading. Below 760px it names the open page. */
export const settingsTitleId = 'settings-title'

/** The heading that names the open category at this width: its own beside the sidebar, the title bar's on phones. */
export function settingsHeading(section: SettingsSection) {
  return document.getElementById(window.matchMedia(settingsSidebarQuery).matches ? `${section}-heading` : settingsTitleId)
}

/**
 * Focus follows the category. On phones the control that was used disappears, so focus moves to the opened
 * category's name, or back to its directory row. Beside the sidebar it stays where it is unless it was lost.
 * The first render keeps the browser's own focus.
 */
export function useSettingsFocus(section: SettingsSection | null) {
  const previous = useRef<SettingsSection | null | undefined>(undefined)
  useEffect(() => {
    const from = previous.current
    previous.current = section
    if (from === undefined || from === section) return
    const phone = !window.matchMedia(settingsSidebarQuery).matches
    const active = document.activeElement
    const lost = !active || active === document.body || active.closest('[hidden]') !== null
    if (!phone && !lost) return
    const target = section
      ? settingsHeading(section)
      : document.querySelector<HTMLElement>(`.settings-nav-link[data-section="${from}"]`)
    target?.focus({ preventScroll: true })
  }, [section])
}

/**
 * Links leaving Settings and the global sign-out action ask first. Normal category changes keep the editors
 * mounted. beforeunload requests the browser's reload/close prompt where supported. App Router has no supported
 * cross-browser blocker for Back/Forward traversals to another route; do not manufacture history entries to trap it.
 */
export function useUnsavedGuard(unsaved: boolean) {
  const router = useRouter()
  const [leaving, setLeaving] = useState<{ href: string } | { decide: (allowed: boolean) => void } | null>(null)
  const decision = useRef<((allowed: boolean) => void) | null>(null)

  useEffect(() => {
    if (!unsaved) return
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    const click = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      const link = (event.target as Element | null)?.closest?.('a[href]')
      if (!link || link.getAttribute('target') === '_blank' || link.hasAttribute('download')) return
      const url = new URL(link.getAttribute('href')!, window.location.href)
      if (url.origin !== window.location.origin || isSettingsPath(url.pathname)) return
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

'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { settingsSidebarQuery } from '@/components/settings/SettingsLayout'
import { useMediaQuery } from '@/lib/hooks/browser-state'
import { isAdministrationSection, isSettingsSection, settingsHref, type SettingsSection } from '@/lib/settings-sections'

// URL-backed category navigation (MAINT-08.3). Categories change with the History API, which Next.js reflects in
// useSearchParams without a server request, so the page stays mounted and keeps unsaved input.

/** Marks a history entry opened from the directory, so "All settings" can step back to it. */
const FROM_DIRECTORY = 'settingsFromDirectory'

/**
 * The category named by the URL. An unknown value, or Administration for a non-administrator, resolves to the
 * directory and is removed from the address. `isAdmin` is null until the member's profile has loaded.
 */
export function useSettingsSection(isAdmin: boolean | null) {
  const router = useRouter()
  const sidebar = useMediaQuery(settingsSidebarQuery)
  const raw = useSearchParams().get('section')
  const canonical = raw === 'community-profile' ? 'account' : raw
  const refused = canonical !== null && (!isSettingsSection(canonical) || ((canonical === 'administration' || isAdministrationSection(canonical)) && isAdmin === false))
  const section = !refused && isSettingsSection(canonical) ? canonical : null

  useEffect(() => {
    // Links saved before categories existed point at #appearance.
    const legacy = raw === null && window.location.hash === '#appearance'
    if (isAdmin && (isAdministrationSection(section) || (section === 'administration' && sidebar))) {
      router.replace(settingsHref(isAdministrationSection(section) ? section : 'registration'))
      return
    }
    if (!legacy && !refused && raw !== 'community-profile') return
    // Deferred: on first load Next.js starts observing history after this component's effects have run.
    const timer = setTimeout(() => window.history.replaceState(null, '', settingsHref(legacy ? 'appearance' : raw === 'community-profile' ? 'account' : null)), 0)
    return () => clearTimeout(timer)
  }, [raw, refused, section, isAdmin, router, sidebar])

  const navigate = useCallback((target: SettingsSection | null) => {
    if (target === section) return
    if (isAdministrationSection(target)) {
      router.push(settingsHref(target))
      return
    }
    if (target === null && window.history.state?.[FROM_DIRECTORY]) {
      window.history.back()
      return
    }
    window.history.pushState({ [FROM_DIRECTORY]: section === null }, '', settingsHref(target))
    window.scrollTo?.(0, 0)
  }, [section, router])

  return { section, navigate }
}

/**
 * Focus follows the category. On phones the control that was used disappears, so focus moves to the opened
 * category's heading, or back to its directory row. Beside the sidebar it stays where it is unless it was lost.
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
      ? document.getElementById(`${section}-heading`)
      : document.querySelector<HTMLElement>(`.settings-nav-link[data-section="${from}"]`)
    target?.focus({ preventScroll: true })
  }, [section])
}

/**
 * Keeps unsaved input from being dropped silently when the member leaves Settings: closing or reloading the tab asks
 * through the browser, and following a link to another page asks first. Moving between categories loses nothing, so
 * it never asks. The browser's Back button to a different page cannot be intercepted.
 */
export function useUnsavedGuard(unsaved: boolean) {
  const [leavingTo, setLeavingTo] = useState<string | null>(null)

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
      if (url.origin !== window.location.origin || url.pathname === window.location.pathname) return
      event.preventDefault() // next/link leaves a prevented click alone
      setLeavingTo(`${url.pathname}${url.search}${url.hash}`)
    }
    window.addEventListener('beforeunload', beforeUnload)
    window.addEventListener('click', click, true)
    return () => {
      window.removeEventListener('beforeunload', beforeUnload)
      window.removeEventListener('click', click, true)
    }
  }, [unsaved])

  return { leavingTo, stay: useCallback(() => setLeavingTo(null), []) }
}

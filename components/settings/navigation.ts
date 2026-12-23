'use client'

import { useCallback, useEffect, useRef } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { settingsSidebarQuery } from '@/components/settings/SettingsLayout'
import { useMediaQuery } from '@/lib/hooks/browser-state'
import { isAdministrationSection, settingsHref, settingsPath, settingsSectionFromPath, type SettingsSection } from '@/lib/settings-sections'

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

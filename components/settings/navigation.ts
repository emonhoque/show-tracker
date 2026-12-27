'use client'

import { useCallback, useEffect, useRef } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { settingsSidebarQuery } from '@/components/settings/SettingsLayout'
import { useMediaQuery } from '@/lib/hooks/browser-state'
import { firstAdministrationSection, isAdministrationSection, settingsHref, settingsPath, settingsSectionFromPath, type SettingsSection } from '@/lib/settings-sections'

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
      router.replace(settingsHref(firstAdministrationSection) + window.location.search)
    }
  }, [pathname, section, isAdmin, sidebar, router])

  const navigate = useCallback((target: SettingsSection | null) => {
    // Beside its sidebar Administration opens on its first page at once: the directory is the page for a phone.
    const href = settingsHref(target === 'administration' && window.matchMedia(settingsSidebarQuery).matches ? firstAdministrationSection : target)
    if (href !== pathname) router.push(href)
  }, [pathname, router])

  return { section, navigate }
}

/** The title bar's heading. It names the open page; from 760px, in Administration, it names Administration. */
export const settingsTitleId = 'settings-title'

/** Whether the page stands beside the sidebar of Administration, whose own heading then names it. */
const besideSidebar = (section: SettingsSection | null) =>
  (section === 'administration' || isAdministrationSection(section)) && window.matchMedia(settingsSidebarQuery).matches

/** The heading that names the open section at this width. */
export function settingsHeading(section: SettingsSection) {
  return document.getElementById(besideSidebar(section) ? `${section}-heading` : settingsTitleId)
}

/**
 * Focus follows the section. The control that opened it is gone with the Board, so focus moves to the section's name, or back to its
 * tile. Beside the sidebar of Administration it stays where it is unless it was lost. The first render keeps the browser's own focus.
 */
export function useSettingsFocus(section: SettingsSection | null) {
  const previous = useRef<SettingsSection | null | undefined>(undefined)
  useEffect(() => {
    const from = previous.current
    previous.current = section
    if (from === undefined || from === section) return
    const active = document.activeElement
    const lost = !active || active === document.body || active.closest('[hidden]') !== null
    if (besideSidebar(section) && !lost) return
    const target = section
      ? settingsHeading(section)
      : document.querySelector<HTMLElement>(`.settings-nav-link[data-section="${isAdministrationSection(from) ? 'administration' : from}"]`)
    target?.focus({ preventScroll: true })
  }, [section])
}

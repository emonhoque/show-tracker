'use client'

import { useCallback, useEffect, useRef } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { settingsSidebarQuery } from '@/components/settings/SettingsLayout'
import { useMediaQuery } from '@/lib/hooks/browser-state'
import type { AdminAccess } from '@/lib/permissions'
import { administrationFor, firstAdministrationSection, isAdministrationSection, mayOpenSection, settingsHref, settingsPath, settingsSectionFromPath, type SettingsSection } from '@/lib/settings-sections'

/** The path is authoritative. Next's nested layout keeps the workspace and editors mounted across these routes. */
export function useSettingsSection(access: AdminAccess | null) {
  const router = useRouter()
  const pathname = usePathname()
  const sidebar = useMediaQuery(settingsSidebarQuery)
  const section = settingsSectionFromPath(pathname) ?? null

  useEffect(() => {
    if (pathname === settingsPath && window.location.hash === '#appearance') {
      router.replace(settingsHref('appearance') + window.location.search)
      return
    }
    if (!access) return
    const entries = administrationFor(access).length
    if (section === 'administration' ? !entries : isAdministrationSection(section) && !mayOpenSection(access, section)) {
      router.replace(settingsPath)
    } else if (section === 'administration' && (sidebar || entries === 1)) {
      // Beside the sidebar the first entry is open at once; a directory with a single entry says nothing at any width.
      router.replace(settingsHref(firstAdministrationSection(access)) + window.location.search)
    }
  }, [pathname, section, access, sidebar, router])

  const navigate = useCallback((target: SettingsSection | null) => {
    // Beside its sidebar Administration opens on its first page at once: the directory is the page for a phone.
    const href = settingsHref(target === 'administration' && window.matchMedia(settingsSidebarQuery).matches ? firstAdministrationSection(access) : target)
    if (href !== pathname) router.push(href)
  }, [pathname, router, access])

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
      // The tile of somebody with a single entry carries that entry, not Administration.
      : document.querySelector<HTMLElement>(`.settings-nav-link[data-section="${from}"]${isAdministrationSection(from) ? ', .settings-nav-link[data-section="administration"]' : ''}`)
    target?.focus({ preventScroll: true })
  }, [section])
}

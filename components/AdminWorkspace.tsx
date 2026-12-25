'use client'

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { usePathname } from 'next/navigation'
import { settingsHeading } from '@/components/settings/navigation'
import { SettingsPanel, settingsSidebarQuery } from '@/components/settings/SettingsLayout'
import { Alert } from '@/components/ui/alert'
import { Skeleton } from '@/components/ui/skeleton'
import { useIsClient, useMediaQuery } from '@/lib/hooks/browser-state'
import { DEMO_ADMIN_NOTICES, DEMO_UI } from '@/lib/demo/presentation'
import { type AdministrationSection } from '@/lib/settings-sections'
// Shared by the administration pages. Loaded with the frame, so a page looks the same opened directly, reloaded or reached from another.
import '@/components/admin/admin-directories.css'
import '@/components/settings/admin-directory.css'

/** The place for a page's actions in the title bar, which is the page's heading below 760px. */
export const SettingsTitleActions = createContext<HTMLElement | null>(null)

/** The two places in the page heading's row that a page fills from wherever its own state lives. */
const HeadingSlots = createContext<{ views: HTMLElement | null; actions: HTMLElement | null }>({ views: null, actions: null })

/** The page's creation action, and any secondary one, beside the heading. */
export function AdminPageActions({ children }: { children: ReactNode }) {
  const { actions } = useContext(HeadingSlots)
  return actions && createPortal(children, actions)
}

/** The page's own views (tabs or a segmented control): beside the heading, or under it on a phone. */
export function AdminPageViews({ children }: { children: ReactNode }) {
  const { views } = useContext(HeadingSlots)
  return views && createPortal(children, views)
}

function createActionsHolder(): HTMLElement | null {
  if (typeof document === 'undefined') return null
  const holder = document.createElement('div')
  holder.className = 'admin-page-actions'
  return holder
}

export function AdminWorkspaceLayout({ section, title, description, children }: {
  section: AdministrationSection
  title: string
  /** Only when it says something the title and the controls do not. */
  description?: string
  children: ReactNode
}) {
  const pathname = usePathname()
  const [views, setViews] = useState<HTMLElement | null>(null)
  const [headingActions, setHeadingActions] = useState<HTMLElement | null>(null)
  const titleActions = useContext(SettingsTitleActions)
  const sidebar = useMediaQuery(settingsSidebarQuery)
  // One element holds the actions and moves between the two headings, so a dialog open in them keeps its input through a resize.
  const [holder] = useState(createActionsHolder)
  const actions = useIsClient() ? holder : null
  const place = sidebar ? headingActions : titleActions ?? headingActions
  useEffect(() => {
    if (!place || !holder) return
    place.append(holder)
    return () => holder.remove()
  }, [place, holder])
  useEffect(() => {
    settingsHeading(section)?.focus({ preventScroll: true })
  }, [section, pathname])
  return (
    <HeadingSlots.Provider value={{ views, actions }}>
      <SettingsPanel section={section} title={title} description={description}
        action={<><div ref={setViews} className="admin-page-views" /><div ref={setHeadingActions} className="admin-page-actions-place" /></>}>
        <div className="settings-admin-content">
          {DEMO_UI && DEMO_ADMIN_NOTICES[section] && <Alert>{DEMO_ADMIN_NOTICES[section]}</Alert>}
          {children}
        </div>
      </SettingsPanel>
    </HeadingSlots.Provider>
  )
}

export function AdminColumns({ children }: { children: ReactNode }) {
  return <div className="settings-admin-columns">{children}</div>
}

export function AdminRecordsLoading({ label, toolbar = false }: { label: string; /** The page draws its search and count with the list. */ toolbar?: boolean }) {
  return (
    <div role="status" className="grid gap-2">
      <span className="sr-only">{label}</span>
      {toolbar && <><Skeleton className="h-11 rounded-control" /><Skeleton className="h-5 w-32 rounded-chip" /></>}
      <Skeleton className="h-15 rounded-card" />
      <Skeleton className="h-15 rounded-card" />
    </div>
  )
}

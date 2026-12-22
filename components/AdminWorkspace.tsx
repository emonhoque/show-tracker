'use client'

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { usePathname } from 'next/navigation'
import { SettingsPanel } from '@/components/settings/SettingsLayout'
import { Alert } from '@/components/ui/alert'
import { Skeleton } from '@/components/ui/skeleton'
import { DEMO_ADMIN_NOTICES, DEMO_UI } from '@/lib/demo/presentation'
import { type AdministrationSection } from '@/lib/settings-sections'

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

export function AdminWorkspaceLayout({ section, title, description, children }: {
  section: AdministrationSection
  title: string
  /** Only when it says something the title and the controls do not. */
  description?: string
  children: ReactNode
}) {
  const pathname = usePathname()
  const [views, setViews] = useState<HTMLElement | null>(null)
  const [actions, setActions] = useState<HTMLElement | null>(null)
  useEffect(() => {
    document.getElementById(`${section}-heading`)?.focus({ preventScroll: true })
  }, [section, pathname])
  return (
    <HeadingSlots.Provider value={{ views, actions }}>
      <SettingsPanel section={section} title={title} description={description}
        action={<><div ref={setViews} className="admin-page-views" /><div ref={setActions} className="admin-page-actions" /></>}>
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

export function AdminRecordsLoading({ label }: { label: string }) {
  return (
    <div role="status" className="grid gap-2">
      <span className="sr-only">{label}</span>
      <Skeleton className="h-15 rounded-card" />
      <Skeleton className="h-15 rounded-card" />
    </div>
  )
}

'use client'

import { useEffect, type ReactNode } from 'react'
import { usePathname } from 'next/navigation'
import { SettingsPanel } from '@/components/settings/SettingsLayout'
import { Alert } from '@/components/ui/alert'
import { Skeleton } from '@/components/ui/skeleton'
import { DEMO_ADMIN_NOTICES, DEMO_UI } from '@/lib/demo/presentation'
import { type AdministrationSection } from '@/lib/settings-sections'

export function AdminWorkspaceLayout({ section, title, description, children }: {
  section: AdministrationSection
  title: string
  description: string
  children: ReactNode
}) {
  const pathname = usePathname()
  useEffect(() => {
    document.getElementById(`${section}-heading`)?.focus({ preventScroll: true })
  }, [section, pathname])
  return (
    <SettingsPanel section={section} title={title} description={description}>
      <div className="settings-admin-content">
        {DEMO_UI && DEMO_ADMIN_NOTICES[section] && <Alert>{DEMO_ADMIN_NOTICES[section]}</Alert>}
        {children}
      </div>
    </SettingsPanel>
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

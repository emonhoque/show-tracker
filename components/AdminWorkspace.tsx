'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { ProfileShell } from '@/components/ProfileShell'
import { SettingsLayout } from '@/components/settings/SettingsLayout'
import { Skeleton } from '@/components/ui/skeleton'
import { ErrorState } from '@/components/ui/state-panel'
import { settingsHref, type AdministrationSection } from '@/lib/settings-sections'

export function AdminWorkspace({ section, title, description, children }: {
  section: AdministrationSection
  title: string
  description: string
  children: ReactNode
}) {
  const router = useRouter()
  const [access, setAccess] = useState<'checking' | 'granted' | 'failed'>('checking')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const request = new AbortController()

    async function checkAccess() {
      try {
        const response = await fetch('/api/profile', { signal: request.signal })
        if (request.signal.aborted) return
        if (response.status === 401) {
          router.push('/auth/login')
          return
        }
        if (!response.ok) {
          setAccess('failed')
          return
        }
        const profile = await response.json()
        if (request.signal.aborted) return
        if (profile?.is_admin) setAccess('granted')
        else router.push('/my-profile/settings')
      } catch {
        if (!request.signal.aborted) setAccess('failed')
      }
    }

    void checkAccess()
    return () => request.abort()
  }, [attempt, router])

  return (
    <AdminWorkspaceLayout section={section} title={title} description={description} showAdministration={access === 'granted'}>
      {access === 'checking' && <AdminRecordsLoading label="Checking administrator access" />}
      {access === 'failed' && (
        <ErrorState title="Could not check administrator access" onRetry={() => {
          setAccess('checking')
          setAttempt((previous) => previous + 1)
        }} />
      )}
      {access === 'granted' && children}
    </AdminWorkspaceLayout>
  )
}

export function AdminWorkspaceLayout({ section, title, description, children, showAdministration = true }: {
  section: AdministrationSection
  title: string
  description: string
  children: ReactNode
  showAdministration?: boolean
}) {
  const router = useRouter()
  const pathname = usePathname()
  useEffect(() => {
    document.getElementById(`${section}-heading`)?.focus({ preventScroll: true })
  }, [section, pathname])
  return (
    <ProfileShell title="Settings" mainClassName="settings-main">
      <SettingsLayout section={section} showAdministration={showAdministration} onNavigate={(target) => router.push(settingsHref(target))}>
        <section className="settings-admin-content" aria-labelledby={`${section}-heading`}>
          <header className="settings-header settings-admin-header">
            <h2 id={`${section}-heading`} className="settings-heading" tabIndex={-1}>{title}</h2>
            <p className="settings-description">{description}</p>
          </header>
          {children}
        </section>
      </SettingsLayout>
    </ProfileShell>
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

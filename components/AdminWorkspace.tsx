'use client'

import { useEffect, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { ErrorState } from '@/components/ui/state-panel'

export function AdminWorkspace({ title, description, children }: {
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
    <AdminWorkspaceLayout title={title} description={description}>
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

export function AdminWorkspaceLayout({ title, description, children }: {
  title: string
  description: string
  children: ReactNode
}) {
  return (
    <main id="main-content" tabIndex={-1} className="mx-auto w-full max-w-[var(--app-content-width)] px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-8 lg:pt-7">
      <header className="border-b border-border pb-4">
        <Button asChild variant="ghost" className="-ms-2.5 mb-1 px-2.5 text-muted-foreground">
          <Link href="/my-profile/settings"><ArrowLeft aria-hidden="true" /> Settings</Link>
        </Button>
        <h1 className="text-2xl font-bold tracking-tight lg:text-3xl">{title}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{description}</p>
      </header>
      <div className="mt-5 lg:mt-7">{children}</div>
    </main>
  )
}

export function AdminColumns({ children }: { children: ReactNode }) {
  return <div className="grid items-start gap-6 lg:grid-cols-[minmax(17rem,0.42fr)_minmax(0,1fr)] lg:gap-8">{children}</div>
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

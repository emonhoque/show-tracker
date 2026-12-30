'use client'

// Studio's settings: whether members have it, and a preview for the administrator alone. Nothing here tells of a member or of what they made. Off,
// everything is kept.
import { startTransition, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { AdminRecordsLoading, AdminWorkspaceLayout } from '@/components/AdminWorkspace'
import { FeatureSwitches, TRY_AGAIN, type SwitchWords } from '@/components/admin/FeatureSwitches'
import { ErrorState } from '@/components/ui/state-panel'
import type { StudioStatus } from '@/app/api/admin/studio/route'

const WORDS: SwitchWords = {
  id: 'studio',
  states: {
    enabled: { on: 'On. Members have Studio in their Profile and can hide it.', off: 'Off. Members see nothing of it. What they made is kept.' },
    preview: { on: 'On. In this browser you have Studio; members do not.', off: 'Off. You see the app as members do.' },
  },
  said: {
    enabled: { on: { title: 'Studio is on', description: 'Members have it now. Each can hide it for themselves.' }, off: { title: 'Studio is off', description: 'Hidden from members. What they made is kept.' } },
    preview: { on: { title: 'Preview is on', description: 'In this browser you have Studio; members do not.' }, off: { title: 'Preview is off', description: 'You see the app as members do.' } },
  },
}

async function patch(change: object) {
  const response = await fetch('/api/admin/studio', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(change) })
  if (!response.ok) throw new Error((await response.json().catch(() => ({})) as { error?: string }).error ?? TRY_AGAIN)
}

export function StudioAdmin() {
  const router = useRouter()
  const [status, setStatus] = useState<StudioStatus | 'failed' | null>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const request = new AbortController()
    fetch('/api/admin/studio', { cache: 'no-store', signal: request.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: StudioStatus | null) => { if (!request.signal.aborted) setStatus(data ?? 'failed') })
      .catch(() => { if (!request.signal.aborted) setStatus('failed') })
    return () => request.abort()
  }, [attempt])
  // The layout is read again, and with it every page the router holds: the navigation, the Profile and Studio's own pages follow at once.
  const save = async (change: object) => { await patch(change); startTransition(() => router.refresh()) }
  return (
    <AdminWorkspaceLayout section="studio" title="Studio" description="Ticket stubs and dream festivals, private to each member. The Journal has a switch of its own; its cards appear in Studio while both are on.">
      <div className="admin-directory-page">
        {status === null ? <AdminRecordsLoading label="Loading Studio’s settings" />
          : status === 'failed' ? <ErrorState title="Could not read Studio’s settings" description="Check your connection and try again." onRetry={() => { setStatus(null); setAttempt((value) => value + 1) }} />
            : <FeatureSwitches words={WORDS} {...status} onChange={(setting, next) => setStatus((now) => (now && now !== 'failed' ? { ...now, [setting]: next } : now))} save={save} />}
      </div>
    </AdminWorkspaceLayout>
  )
}

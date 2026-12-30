'use client'

import { useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { AdminRecordsLoading, AdminWorkspaceLayout } from '@/components/AdminWorkspace'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { ErrorState } from '@/components/ui/state-panel'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import type { AccessStatus } from '@/app/api/admin/access/route'
import { readAccess } from '@/components/admin/access'
import { AccessAreas } from '@/components/admin/AccessAreas'
import { AccessPeople } from '@/components/admin/AccessPeople'
import { FeatureAccess } from '@/components/admin/FeatureAccess'
import { useFeatures } from '@/components/features/FeatureVisibility'
import type { Draft } from '@/lib/feature-admin'
import { useUnsavedGuard } from '@/lib/hooks/use-unsaved-guard'
import './access.css'

const VIEWS = [['features', 'Features'], ['people', 'People'], ['areas', 'Areas']] as const
type View = (typeof VIEWS)[number][0]
const PATH = '/profile/settings/admin/access'
const addressOf = (view: View, member?: string) => PATH + (view === 'features' ? '' : `?tab=${view}${member ? `&member=${member}` : ''}`)

/** Who has which feature, and who may administer what (V2.3.6, FT-0407 and FT-0408). The view and the person are part of the address. */
export function AccessManagement() {
  const search = useSearchParams(), router = useRouter()
  const view = VIEWS.find(([id]) => id === search.get('tab'))?.[0] ?? 'features'
  const [status, setStatus] = useState<AccessStatus | 'failed' | null>(null)
  const [attempt, setAttempt] = useState(0)
  // What is not saved yet stands above the three views, so changing between them loses nothing. Leaving the page asks first.
  const [draft, setDraft] = useState<Draft>({})
  const { pending, leave, stay } = useUnsavedGuard(Object.keys(draft).length > 0)
  useEffect(() => {
    const request = new AbortController()
    // What is shown stays when it cannot be read again.
    const failed = () => { if (!request.signal.aborted) setStatus((shown) => shown ?? 'failed') }
    readAccess(request.signal).then((data) => { if (!data) failed(); else if (!request.signal.aborted) setStatus(data) }).catch(failed)
    return () => request.abort()
  }, [attempt])
  // After a change: what is shown stays until the new state is here, also when it cannot be read.
  const reread = async () => {
    const data = await readAccess(new AbortController().signal).catch(() => null)
    if (data) setStatus(data)
    return data
  }
  // Who has a feature also decides what the administrator's own navigation holds, so the layout is read again and nothing has to be reloaded by hand.
  const featureChanged = () => { router.refresh(); return reread() }
  // Changed on another device (FeatureSync): the page follows, unless something here is not saved yet. That stands on what was seen, and saving it says so.
  const off = useFeatures().off.join()
  const [seen, setSeen] = useState(off)
  if (off !== seen) { setSeen(off); if (!Object.keys(draft).length) setAttempt((value) => value + 1) }
  const open = (next: View, member?: string) => window.history[next === view && !member ? 'replaceState' : 'pushState'](null, '', addressOf(next, member))
  return (
    <AdminWorkspaceLayout section="access" title="Access Management" description="Who has which feature, and who may administer what.">
      <div className="admin-directory-page">
        {status === null ? <AdminRecordsLoading label="Loading who has access" />
          : status === 'failed' ? <ErrorState title="Could not read who has access" description="Check your connection and try again." onRetry={() => { setStatus(null); setAttempt((value) => value + 1) }} />
            : (
              <Tabs value={view} onValueChange={(value) => open(value as View)} activationMode="manual" className="gap-5">
                <TabsList aria-label="Access Management" className="w-full sm:w-fit">
                  {VIEWS.map(([id, label]) => <TabsTrigger key={id} value={id} className="px-2 sm:px-3.5">{label}</TabsTrigger>)}
                </TabsList>
                <TabsContent value="features"><FeatureAccess status={status} draft={draft} onDraft={setDraft} start={search.get('feature')} onReread={featureChanged} /></TabsContent>
                <TabsContent value="people"><AccessPeople status={status} member={search.get('member')} onOpen={(member) => open('people', member ?? undefined)} onChanged={async () => { await reread() }} /></TabsContent>
                <TabsContent value="areas"><AccessAreas status={status} onOpen={(member) => open('people', member)} /></TabsContent>
              </Tabs>
            )}
      </div>
      <ConfirmDialog open={pending} onOpenChange={(next) => { if (!next) stay() }} title="Discard unsaved changes?" description="Feature availability has changes that are not saved."
        confirmLabel="Discard changes" cancelLabel="Keep editing" onConfirm={leave} />
    </AdminWorkspaceLayout>
  )
}

'use client'

import { useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { AdminPageViews, AdminRecordsLoading, AdminWorkspaceLayout } from '@/components/AdminWorkspace'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { ErrorState } from '@/components/ui/state-panel'
import type { AccessStatus } from '@/app/api/admin/access/route'
import { readAccess } from '@/components/admin/access'
import { AccessPeople, type PermissionDrafts } from '@/components/admin/AccessPeople'
import { FeatureAccess } from '@/components/admin/FeatureAccess'
import { useFeatures } from '@/components/features/FeatureVisibility'
import type { Draft } from '@/lib/feature-admin'
import { useUnsavedGuard } from '@/lib/hooks/use-unsaved-guard'
import { orderedPermissions, permissionDraft, withDraft } from '@/lib/permissions'
import './access.css'

const PATH = '/profile/settings/admin/access'
const addressOf = (part: { feature?: string | null; member?: string | null } | 'people') => (part === 'people' ? `${PATH}?tab=people` : part.member ? `${PATH}?tab=people&member=${part.member}` : part.feature ? `${PATH}?feature=${part.feature}` : PATH)

/** The drafts on a newer state: what has happened meanwhile is no change any more, and nothing is left for somebody who became a full administrator. */
const carryPermissions = (drafts: PermissionDrafts, now: AccessStatus): PermissionDrafts => Object.fromEntries(Object.entries(drafts).flatMap(([id, draft]) => {
  if (now.administrators.some((one) => one.id === id)) return []
  const has = orderedPermissions(now.people.find((one) => one.id === id)?.permissions.map(({ permission }) => permission) ?? [])
  const next = permissionDraft(has, withDraft(has, draft))
  return next ? [[id, next]] : []
}))

/** Who has which feature, and who may administer what (V2.3.6, FT-0407 and FT-0408). The view, the feature and the person are part of the address. */
export function AccessManagement() {
  const search = useSearchParams(), router = useRouter()
  // "areas" was a view of its own; who administers what now stands beside the people.
  const view = ['people', 'areas'].includes(search.get('tab') ?? '') ? 'people' : 'features'
  const [status, setStatus] = useState<AccessStatus | 'failed' | null>(null)
  const [attempt, setAttempt] = useState(0)
  // What is not saved yet stands above both views, so changing between them loses nothing. Leaving the page asks first.
  const [draft, setDraft] = useState<Draft>({})
  const [permissions, setPermissions] = useState<PermissionDrafts>({})
  const unsaved = Object.keys(draft).length > 0
  const { pending, leave, stay } = useUnsavedGuard(unsaved || Object.keys(permissions).length > 0)
  const show = (data: AccessStatus) => { setStatus(data); setPermissions((drafts) => carryPermissions(drafts, data)) }
  useEffect(() => {
    const request = new AbortController()
    // What is shown stays when it cannot be read again.
    const failed = () => { if (!request.signal.aborted) setStatus((shown) => shown ?? 'failed') }
    readAccess(request.signal).then((data) => { if (!data) failed(); else if (!request.signal.aborted) show(data) }).catch(failed)
    return () => request.abort()
  }, [attempt])
  // After a change: what is shown stays until the new state is here, also when it cannot be read.
  const reread = async () => {
    const data = await readAccess(new AbortController().signal).catch(() => null)
    if (data) show(data)
    return data
  }
  // Who has a feature also decides what the administrator's own navigation holds, so the layout is read again and nothing has to be reloaded by hand.
  const featureChanged = () => { router.refresh(); return reread() }
  // Changed on another device (FeatureSync): the page follows, unless something here is not saved yet. That stands on what was seen, and saving it says so.
  const off = useFeatures().off.join()
  const [seen, setSeen] = useState(off)
  if (off !== seen) { setSeen(off); if (!unsaved) setAttempt((value) => value + 1) }
  const go = (address: string, how: 'pushState' | 'replaceState' = 'pushState') => window.history[how](null, '', address)
  return (
    <AdminWorkspaceLayout section="access" title="Access Management">
      <AdminPageViews>
        <SegmentedControl label="View" value={view} onValueChange={(next) => go(next === 'people' ? addressOf('people') : PATH)} options={[{ value: 'features', label: 'Features' }, { value: 'people', label: 'People' }]} />
      </AdminPageViews>
      <div className="admin-directory-page">
        {status === null ? <AdminRecordsLoading label="Loading access" />
          : status === 'failed' ? <ErrorState title="Couldn’t load access" description="Check your connection and try again." onRetry={() => { setStatus(null); setAttempt((value) => value + 1) }} />
            : view === 'features' ? <FeatureAccess status={status} draft={draft} onDraft={setDraft} about={search.get('feature')} onAbout={(feature) => go(addressOf({ feature }), 'replaceState')} onReread={featureChanged} />
              : <AccessPeople status={status} drafts={permissions} onDrafts={setPermissions} member={search.get('member')} onOpen={(member) => go(member ? addressOf({ member }) : addressOf('people'))} onFeature={(feature) => go(addressOf({ feature }))} onChanged={async () => { await reread() }} />}
      </div>
      <ConfirmDialog open={pending} onOpenChange={(next) => { if (!next) stay() }} title="Discard changes?" description="Your changes to access have not been saved."
        confirmLabel="Discard" cancelLabel="Keep editing" onConfirm={leave} />
    </AdminWorkspaceLayout>
  )
}

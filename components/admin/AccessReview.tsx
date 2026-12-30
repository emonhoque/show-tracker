'use client'

import { useRef } from 'react'
import { ArrowRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { effects, type Draft, type FeaturesNow } from '@/lib/feature-admin'
import { CORRECTION_PERMISSIONS, permissionLabel, type Permission } from '@/lib/permissions'

/** The confirmation of Access Management. The focus starts on Cancel, and closing it in any other way than by its button changes nothing. */
function Review({ title, description, busy, error, onCancel, onConfirm, children }: { title: string; description: string; busy: boolean; error?: string; onCancel: () => void; onConfirm: () => void; children?: React.ReactNode }) {
  const cancel = useRef<HTMLButtonElement>(null)
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onCancel() }}>
      <DialogContent size="complex" busy={busy} onOpenAutoFocus={(event) => { event.preventDefault(); cancel.current?.focus() }}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogBody>{children}</DialogBody>
        <DialogFooter error={error}>
          <Button ref={cancel} type="button" variant="outline" disabled={busy} onClick={onCancel}>Cancel</Button>
          <Button type="button" loading={busy} onClick={onConfirm}>{busy ? 'Saving…' : 'Save changes'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Every changed feature with its setting before and after, who gets or loses it, its parts, and what stops or resumes behind it. */
export function FeatureReview({ status, draft, ...shared }: { status: FeaturesNow; draft: Draft; busy: boolean; onCancel: () => void; onConfirm: () => void }) {
  const changes = effects(status, draft)
  return (
    <Review {...shared} title={changes.length === 1 ? 'Save 1 change?' : `Save ${changes.length} changes?`} description="Changes apply immediately. No member data is deleted.">
      <ul className="access-review">
        {changes.map((change) => (
          <li key={change.feature}>
            <div className="access-review-head">
              <h3>{change.label}</h3>
              <p>{change.from !== change.to && <><span className="sr-only">from </span><span>{change.from}</span><ArrowRight aria-hidden="true" /><span className="sr-only"> to </span></>}<strong>{change.to}</strong></p>
            </div>
            <p>{change.who}</p>
            {change.also.map((line) => <p key={line} className="access-review-also">{line}</p>)}
          </li>
        ))}
      </ul>
    </Review>
  )
}

/** What a member may administer, before and after. */
export function PermissionReview({ name, has, wanted, ...shared }: { name: string; has: readonly Permission[]; wanted: readonly Permission[]; busy: boolean; error?: string; onCancel: () => void; onConfirm: () => void }) {
  const lists = [['Adding', wanted.filter((one) => !has.includes(one))], ['Removing', has.filter((one) => !wanted.includes(one))]] as const
  const corrections = lists[0][1].some((one) => (CORRECTION_PERMISSIONS as readonly Permission[]).includes(one))
  return (
    <Review {...shared} title={`Update ${name}’s access?`} description={wanted.length ? 'Changes apply immediately.' : `${name} will no longer have access to Administration.`}>
      <ul className="access-review">
        {lists.map(([label, permissions]) => permissions.length > 0 && (
          <li key={label}>
            <h3>{label}</h3>
            {permissions.map((permission) => <p key={permission}>{permissionLabel(permission)}</p>)}
            {label === 'Adding' && corrections && <p className="access-review-also">Includes reviewing corrections for these areas, with the names of the members who sent them.</p>}
          </li>
        ))}
      </ul>
    </Review>
  )
}

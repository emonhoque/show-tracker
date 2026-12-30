'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { ArrowLeft, ChevronDown, ChevronRight, History, MoreHorizontal, UserMinus } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { AdminRecordsLoading } from '@/components/AdminWorkspace'
import { Avatar } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button, IconButton } from '@/components/ui/button'
import { Disclosure } from '@/components/ui/disclosure'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { CheckboxField, Switch } from '@/components/ui/form'
import { ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import type { AccessPerson, AccessStatus, PersonWithPermissions } from '@/app/api/admin/access/route'
import { AccessBar } from '@/components/admin/AccessBar'
import { AccessError, changeAccess, readPerson, TRY_AGAIN } from '@/components/admin/access'
import type { PermissionDrafts } from '@/components/admin/AccessPeople'
import { PermissionReview } from '@/components/admin/AccessReview'
import { failureText } from '@/lib/failure-text'
import type { AvailableFeature } from '@/lib/feature-access'
import { accessOf } from '@/lib/feature-admin'
import { requestUnsavedExitDecision } from '@/lib/confirm-unsaved-exit'
import { grantableAreas, orderedPermissions as ordered, PERMISSION_AREAS, PERMISSION_SETS, permissionDraft, RESERVED, withDraft, type Permission, type PermissionArea } from '@/lib/permissions'

interface Shared { status: AccessStatus; drafts: PermissionDrafts; onDrafts: (next: (drafts: PermissionDrafts) => PermissionDrafts) => void; onFeature: (feature: AvailableFeature) => void; onChanged: () => Promise<void> }

/** One person: what they may administer, and which features they have. Full administrators are information: they are made in the database only. */
export function AccessPersonPage({ id, onBack, ...shared }: Shared & { id: string; onBack: () => void }) {
  const known = shared.status.people.find((person) => person.id === id), administrator = shared.status.administrators.find((person) => person.id === id)
  const [read, setRead] = useState<AccessPerson | 'gone' | 'failed' | null>(null)
  const [attempt, setAttempt] = useState(0)
  const found = known ?? administrator, missing = !found
  // Somebody whose last permission went meanwhile stays on the page, with what it says, while they are read again.
  const [kept, setKept] = useState<AccessPerson | null>(found ?? null)
  if (found && found !== kept) setKept(found)
  useEffect(() => {
    if (!missing) return
    const request = new AbortController()
    readPerson(id, request.signal).then((person) => { if (!request.signal.aborted) setRead(person ?? 'gone') }).catch(() => { if (!request.signal.aborted) setRead('failed') })
    return () => request.abort()
  }, [id, missing, attempt])
  const person = found ?? (read && typeof read === 'object' ? read : read === 'gone' ? null : kept)
  return (
    <>
      <Button type="button" variant="ghost" className="access-back" onClick={onBack}><ArrowLeft aria-hidden="true" />All people</Button>
      {person ? <Person {...shared} person={person} held={known?.permissions ?? []} administrator={Boolean(administrator)} />
        : read === null ? <AdminRecordsLoading label="Loading member" />
          : read === 'gone' ? <ErrorState title="Member not found" description="The account may have been removed." />
            : <ErrorState title="Couldn’t load this member" description="Check your connection and try again." onRetry={() => { setRead(null); setAttempt((n) => n + 1) }} />}
    </>
  )
}

function Person({ person, held, administrator, status, drafts, onDrafts, onFeature, onChanged }: Shared & { person: AccessPerson; held: PersonWithPermissions['permissions']; administrator: boolean }) {
  const { showToast } = useToast(), router = useRouter()
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus() }, [])
  const has = ordered(held.map(({ permission }) => permission))
  const wanted = withDraft(has, drafts[person.id])
  /** What the confirmation shows, before and after: exactly this is sent, whatever is read again meanwhile. */
  const [reviewing, setReviewing] = useState<{ has: readonly Permission[]; wanted: readonly Permission[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const draft = (next: readonly Permission[] | null) => {
    setError('')
    const change = next && permissionDraft(has, next)
    // Of the drafts as they are now: reading the state again may have settled those of others meanwhile.
    onDrafts((now) => { const rest = { ...now }; delete rest[person.id]; return change ? { ...rest, [person.id]: change } : rest })
  }
  const set = (area: PermissionArea, permission: Permission, on: boolean) => {
    // The additional permission goes with the ordinary one.
    const without = permission === area.manage.permission ? [permission, area.stronger?.permission] : [permission]
    draft(ordered(on ? [...wanted, permission] : wanted.filter((one) => !without.includes(one))))
  }
  const save = async ({ has: expected, wanted: permissions }: { has: readonly Permission[]; wanted: readonly Permission[] }) => {
    setBusy(true)
    setError('')
    try {
      await changeAccess({ change: 'permissions', member: person.id, permissions, expected })
      await onChanged()
      draft(null)
      setReviewing(null)
      showToast({ title: `${person.name}’s access updated`, type: 'success', duration: 5000 })
      heading.current?.focus()
    } catch (caught) {
      // What was confirmed stood on another state: the switches show the saved one, and nothing is sent again by itself.
      if (caught instanceof AccessError && caught.stale) { await onChanged(); draft(null) }
      setReviewing(null)
      setError(failureText(caught, TRY_AGAIN))
    } finally { setBusy(false) }
  }
  /** A menu item is no link, so the page asks for itself what the guard asks at a link. */
  const history = async () => { if (await (requestUnsavedExitDecision() ?? true)) router.push(`/profile/settings/admin/audit?entity=${person.id}`) }
  const areas = grantableAreas(status.grantable), changed = permissionDraft(has, wanted) !== null
  const sets = PERMISSION_SETS.map(({ label, permissions }) => ({ label, permissions: ordered(permissions).filter((one) => status.grantable.includes(one)) })).filter(({ permissions }) => permissions.length > 0)
  const areaNames = (permissions: readonly Permission[]) => PERMISSION_AREAS.filter(({ manage }) => permissions.includes(manage.permission)).map(({ label }) => label).join(', ')
  return (
    <>
      <header className="access-person">
        <Avatar name={person.name} url={person.avatar_url} size={52} />
        <div>
          <h3 ref={heading} tabIndex={-1}>{person.name}</h3>
          <p>{[person.username && `@${person.username}`, administrator ? 'Full administrator' : has.length > 0 && 'Administrator'].filter(Boolean).join(' · ') || 'Member'}{!person.active && <Badge variant="warning">Suspended</Badge>}</p>
        </div>
        {!administrator && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild><IconButton type="button" variant="outline" label={`More actions for ${person.name}`} disabled={busy}><MoreHorizontal aria-hidden="true" /></IconButton></DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => void history()}><History aria-hidden="true" />Change history</DropdownMenuItem>
              {has.length > 0 && <><DropdownMenuSeparator /><DropdownMenuItem onSelect={() => { setError(''); setReviewing({ has, wanted: [] }) }}><UserMinus aria-hidden="true" />Remove all administrative access</DropdownMenuItem></>}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </header>
      <section className="access-section" aria-labelledby="access-administrative">
        <div className="access-section-head">
          <h3 id="access-administrative">Administrative access</h3>
          {!administrator && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button type="button" size="sm" variant="outline" disabled={busy}>Apply preset<ChevronDown aria-hidden="true" /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="access-menu">
                {sets.map(({ label, permissions }) => <DropdownMenuItem key={label} onSelect={() => draft(permissions)}><span>{label}<small>{areaNames(permissions)}</small></span></DropdownMenuItem>)}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        {administrator ? <p className="access-group access-note">Full administrators have access to every area. This role can’t be changed here.</p> : (
          <>
            <ul className="access-group access-permissions">
              {areas.map((area) => <AreaRow key={area.id} area={area} wanted={wanted} busy={busy} onSet={(permission, on) => set(area, permission, on)} />)}
            </ul>
            <Disclosure as="h4" title="Reserved for full administrators" className="access-reserved"><p className="admin-card-lede">{RESERVED}</p></Disclosure>
          </>
        )}
      </section>
      <FeaturesOf person={person} status={status} onFeature={onFeature} />
      {(changed || error) && <AccessBar text={changed ? `Unsaved changes for ${person.name}` : 'No unsaved changes'} note={error} blocked={!changed} busy={busy} onDiscard={() => draft(null)} onSave={() => { setError(''); setReviewing({ has, wanted }) }} />}
      {reviewing && <PermissionReview name={person.name} {...reviewing} busy={busy} onCancel={() => setReviewing(null)} onConfirm={() => void save(reviewing)} />}
    </>
  )
}

function AreaRow({ area, wanted, busy, onSet }: { area: PermissionArea; wanted: readonly Permission[]; busy: boolean; onSet: (permission: Permission, on: boolean) => void }) {
  const id = useId(), on = wanted.includes(area.manage.permission), { stronger } = area
  return (
    <li>
      <div>
        <p id={`${id}-label`}>{area.label}</p>
        <small id={`${id}-about`}>{area.manage.about}</small>
      </div>
      <Switch checked={on} disabled={busy} aria-label={area.manage.label} aria-describedby={`${id}-about`} onCheckedChange={(next) => onSet(area.manage.permission, next)} />
      {stronger && on && <CheckboxField label={stronger.short} description={stronger.about} aria-label={stronger.label} checked={wanted.includes(stronger.permission)} disabled={busy} onChange={(event) => onSet(stronger.permission, event.target.checked)} />}
    </li>
  )
}

/** Which features this person has, the exceptions first and with the reason. */
function FeaturesOf({ person, status, onFeature }: { person: AccessPerson; status: AccessStatus; onFeature: (feature: AvailableFeature) => void }) {
  const [all, setAll] = useState(false)
  const features = status.features.map((feature) => ({ feature, reason: accessOf(status, feature, person.id) })), without = features.filter(({ reason }) => reason !== null)
  const shown = all ? [...without, ...features.filter(({ reason }) => reason === null)] : without
  return (
    <section className="access-section" aria-labelledby="access-features">
      <div className="access-section-head">
        <h3 id="access-features">Feature access</h3>
        <p>{person.active ? `${features.length - without.length} of ${features.length} available` : 'None while suspended'}</p>
      </div>
      {person.active && (
        <>
          {shown.length > 0 && (
            <ul className="access-group access-links">
              {shown.map(({ feature, reason }) => <li key={feature.feature}><button type="button" onClick={() => onFeature(feature.feature)}><span>{feature.label}</span><small>{reason ?? 'Available'}</small><ChevronRight aria-hidden="true" /></button></li>)}
            </ul>
          )}
          {without.length < features.length && <div><Button type="button" variant="ghost" className="-ml-3" onClick={() => setAll(!all)}>{all ? 'Show unavailable only' : 'Show all features'}</Button></div>}
        </>
      )}
    </section>
  )
}

'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { ArrowLeft, Plus } from 'lucide-react'
import Link from '@/components/PressLink'
import { AdminRecordsLoading } from '@/components/AdminWorkspace'
import { Alert } from '@/components/ui/alert'
import { Avatar } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Switch } from '@/components/ui/form'
import { IdentityList, IdentityRow } from '@/components/ui/identity-row'
import { ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import type { AccessPerson, AccessStatus, PersonWithPermissions } from '@/app/api/admin/access/route'
import { AccessError, changeAccess, readPerson, TRY_AGAIN } from '@/components/admin/access'
import { PersonPicker } from '@/components/admin/PersonPicker'
import { formatAdminDate } from '@/lib/admin-time'
import { failureText } from '@/lib/failure-text'
import { accessSentences, areasText, grantableAreas, isPermission, PERMISSION_SETS, PERMISSIONS, type Permission, type PermissionArea } from '@/lib/permissions'

const face = (person: AccessPerson) => <Avatar name={person.name} url={person.avatar_url} size={36} className="text-xs" />
const ordered = (list: readonly string[]): Permission[] => PERMISSIONS.filter((permission) => list.includes(permission))

/** Who may administer something, and one person's page (FT-0408). Full administrators are information: they are made in the database only. */
export function AccessPeople({ status, member, onOpen, onChanged }: { status: AccessStatus; /** The person whose page is open. */ member: string | null; onOpen: (member: string | null) => void; onChanged: () => Promise<void> }) {
  const [picking, setPicking] = useState(false)
  const [opened, setOpened] = useState<string | null>(null)
  const list = useRef<HTMLDivElement>(null)
  // Back from a person's page: the focus goes to their row.
  useEffect(() => {
    if (member || !opened) return
    ;(list.current?.querySelector<HTMLElement>(`[data-person="${opened}"]`) ?? list.current?.querySelector<HTMLElement>('[data-add]'))?.focus()
  }, [member, opened])
  if (member) return <PersonPage key={member} id={member} status={status} onBack={() => { setOpened(member); onOpen(null) }} onChanged={onChanged} />
  return (
    <div ref={list} className="grid gap-5">
      <section className="grid gap-2" aria-labelledby="access-people">
        <h3 id="access-people" className="admin-section-title">Members who may administer something</h3>
        {status.people.length === 0 ? <p className="admin-card-lede">Nobody yet. You can let a member look after single areas, without making them a full administrator.</p> : (
          <IdentityList>
            {status.people.map((person) => (
              <IdentityRow key={person.id} thumb={face(person)} title={person.name} meta={`${areasText(person.permissions.map(({ permission }) => permission)) || 'An area this version does not know'}${person.active ? '' : '. Suspended: has no effect'}`}
                actions={<Button type="button" variant="outline" data-person={person.id} onClick={() => onOpen(person.id)}>Open<span className="sr-only"> {person.name}</span></Button>} />
            ))}
          </IdentityList>
        )}
        <div><Button type="button" variant="outline" data-add="" onClick={() => setPicking(true)}><Plus aria-hidden="true" />Add somebody</Button></div>
      </section>
      <section className="grid gap-2" aria-labelledby="access-administrators">
        <h3 id="access-administrators" className="admin-section-title">Full administrators</h3>
        <p className="admin-card-lede">Everything. Changed only in the database.</p>
        <IdentityList>
          {status.administrators.map((person) => <IdentityRow key={person.id} thumb={face(person)} title={person.name} meta={person.active ? (person.username ? `@${person.username}` : undefined) : 'Suspended: has no effect'} />)}
        </IdentityList>
      </section>
      {picking && (
        <PersonPicker title="Who may administer something?" description="You choose the areas on the next page. Nothing is given yet." action="Choose" onClose={() => setPicking(false)}
          without={(person) => (status.administrators.some(({ id }) => id === person.id) ? 'Full administrator' : null)} onPick={(person) => { setPicking(false); onOpen(person.id) }} />
      )}
    </div>
  )
}

function PersonPage({ id, status, onBack, onChanged }: { id: string; status: AccessStatus; onBack: () => void; onChanged: () => Promise<void> }) {
  const known = status.people.find((person) => person.id === id)
  const administrator = status.administrators.find((person) => person.id === id)
  const [read, setRead] = useState<AccessPerson | 'gone' | 'failed' | null>(null)
  const [attempt, setAttempt] = useState(0)
  const found = known ?? administrator
  const missing = !found
  useEffect(() => {
    if (!missing) return
    const request = new AbortController()
    readPerson(id, request.signal).then((person) => { if (!request.signal.aborted) setRead(person ?? 'gone') }).catch(() => { if (!request.signal.aborted) setRead('failed') })
    return () => request.abort()
  }, [id, missing, attempt])
  const person = found ?? (read && typeof read === 'object' ? read : null)
  return (
    <div className="grid gap-5">
      <div><Button type="button" variant="ghost" className="-ml-3" onClick={onBack}><ArrowLeft aria-hidden="true" />All people</Button></div>
      {person ? <Person person={person} held={known?.permissions ?? []} administrator={Boolean(administrator)} status={status} onChanged={onChanged} />
        : read === null ? <AdminRecordsLoading label="Loading this member" />
          : read === 'gone' ? <ErrorState title="This member does not exist any more" description="Go back and choose another one." />
            : <ErrorState title="Could not read this member" description="Check your connection and try again." onRetry={() => { setRead(null); setAttempt((n) => n + 1) }} />}
    </div>
  )
}

function Person({ person, held, administrator, status, onChanged }: { person: AccessPerson; held: PersonWithPermissions['permissions']; administrator: boolean; status: AccessStatus; onChanged: () => Promise<void> }) {
  const { showToast } = useToast(), id = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus() }, [])
  const has = ordered(held.map(({ permission }) => permission).filter(isPermission))
  /** What the switches say. Null: as it is stored. */
  const [draft, setDraft] = useState<Permission[] | null>(null)
  const [clearing, setClearing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const wanted = draft ?? has, changed = wanted.join() !== has.join()
  const set = (permission: Permission, on: boolean, area: PermissionArea) => {
    setError('')
    // The stronger permission goes with the ordinary one.
    const without = on ? [] : permission === area.manage.permission ? [permission, area.stronger?.permission] : [permission]
    setDraft(ordered(on ? [...wanted, permission] : wanted.filter((one) => !without.includes(one))))
  }
  const save = async (permissions: Permission[]) => {
    setBusy(true)
    setError('')
    try {
      await changeAccess({ change: 'permissions', member: person.id, permissions, expected: has })
      showToast({ title: permissions.length ? `Saved for ${person.name}` : `${person.name} may not administer anything any more`, description: 'It works with their next step.', type: 'success', duration: 5000 })
      await onChanged()
      setDraft(null)
      setClearing(false)
      heading.current?.focus()
    } catch (caught) {
      setError(failureText(caught, TRY_AGAIN))
      if (caught instanceof AccessError && caught.stale) { await onChanged(); setDraft(null); setClearing(false) }
    } finally { setBusy(false) }
  }
  const areas = grantableAreas(status.grantable)
  const sets = PERMISSION_SETS.map(({ label, permissions }) => ({ label, permissions: permissions.filter((one) => status.grantable.includes(one)) })).filter(({ permissions }) => permissions.length > 0)
  const given = held.map(({ given_at }) => given_at).sort().at(-1)
  return (
    <>
      <header className="access-person">
        {face(person)}
        <div className="min-w-0">
          <h3 ref={heading} tabIndex={-1} className="access-person-name">{person.name}</h3>
          <p className="admin-card-lede">{[person.username && `@${person.username}`, !person.active && 'Suspended: nothing here has an effect'].filter(Boolean).join('. ') || 'Member'}</p>
        </div>
      </header>
      {administrator ? <p>Full administrator: everything. This is changed only in the database.</p> : (
        <>
          <div className="grid gap-2" role="group" aria-label="Start with">
            <p className="admin-card-lede">Turn on what this person should look after. These fill in the switches:</p>
            <div className="access-holders">
              {sets.map(({ label, permissions }) => <Button key={label} type="button" variant="outline" disabled={busy} onClick={() => { setError(''); setDraft(ordered([...wanted, ...permissions])) }}>{label}</Button>)}
            </div>
          </div>
          <div className="admin-cards">
            {areas.map((area) => (
              <fieldset key={area.id} className="admin-card access-area">
                <legend>{area.label}</legend>
                <PermissionSwitch id={`${id}-${area.id}`} text={`Can ${area.manage.can}.`} label={area.manage.label} on={wanted.includes(area.manage.permission)} busy={busy} onChange={(on) => set(area.manage.permission, on, area)} />
                {area.stronger && (
                  <PermissionSwitch strong id={`${id}-${area.id}-more`} text={wanted.includes(area.manage.permission) ? `Can ${area.stronger.can}.` : `Can ${area.stronger.can}. Needs “${area.manage.label}”.`} label={area.stronger.label}
                    on={wanted.includes(area.stronger.permission)} off={!wanted.includes(area.manage.permission)} busy={busy} onChange={(on) => set(area.stronger!.permission, on, area)} />
                )}
                {area.not && <p className="admin-card-lede">{area.not}</p>}
              </fieldset>
            ))}
          </div>
          <section className="access-result" aria-labelledby={`${id}-result`}>
            <h4 id={`${id}-result`} className="admin-section-title">{changed ? `After saving, ${person.name}` : `Now ${person.name}`}</h4>
            <ul className="admin-samples" role="status">
              {(wanted.length ? accessSentences(wanted) : ['Has what every member has, and no more.']).map((sentence) => <li key={sentence}>{sentence}</li>)}
            </ul>
            {!changed && given && <p className="admin-card-lede">Last given on {formatAdminDate(given)}.</p>}
            {error && !clearing && <Alert tone="danger">{error}</Alert>}
            <div className="admin-card-actions">
              <Button type="button" loading={busy && !clearing} disabled={!changed} onClick={() => void save(wanted)}>Save</Button>
              {changed && <Button type="button" variant="outline" disabled={busy} onClick={() => { setDraft(null); setError('') }}>Discard changes</Button>}
              <Button type="button" variant="outline" disabled={busy || has.length === 0} onClick={() => { setError(''); setClearing(true) }}>Take away everything</Button>
            </div>
          </section>
        </>
      )}
      <section className="grid gap-2" aria-labelledby={`${id}-features`}>
        <h4 id={`${id}-features`} className="admin-section-title">Features</h4>
        <ul className="access-links">
          {status.features.filter(({ selectable }) => selectable).map((feature) => {
            const listed = feature.selected.some((one) => one.id === person.id)
            const text = feature.audience === 'everyone' ? 'everyone has it' : listed ? (feature.audience === 'selected' ? 'has it' : 'on the list, off at the moment') : 'does not have it'
            return <li key={feature.feature}><Link href={`/profile/settings/admin/access?feature=${feature.feature}`}>{feature.label}</Link>: {text}</li>
          })}
        </ul>
      </section>
      {clearing && (
        <ConfirmDialog open onOpenChange={(open) => { if (!open) { setClearing(false); setError('') } }} title={`Take away everything from ${person.name}?`} description="They have what every member has, with their next step. What they did stays, and stays in the audit log."
          confirmLabel="Take away" loadingLabel="Saving…" tone="destructive" loading={busy} error={error || undefined} onConfirm={() => void save([])} />
      )}
    </>
  )
}

function PermissionSwitch({ id, label, text, on, off = false, strong = false, busy, onChange }: { id: string; label: string; text: string; on: boolean; /** Not available without the ordinary permission. */ off?: boolean; strong?: boolean; busy: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="access-permission access-switch" data-strong={strong ? '' : undefined}>
      <div className="min-w-0">
        <p id={`${id}-label`} className="access-switch-label">{label}</p>
        <p id={`${id}-text`} className="admin-card-lede">{text}</p>
      </div>
      <span className="access-switch-end"><span aria-hidden="true">{on ? 'On' : 'Off'}</span><Switch checked={on} disabled={off} aria-disabled={busy || undefined} aria-labelledby={`${id}-label`} aria-describedby={`${id}-text`} onCheckedChange={(next) => { if (!busy) onChange(next) }} /></span>
    </div>
  )
}

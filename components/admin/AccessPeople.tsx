'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { LayoutGrid } from 'lucide-react'
import { Avatar } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Disclosure } from '@/components/ui/disclosure'
import { SearchField } from '@/components/ui/search-field'
import type { AccessPerson, AccessStatus } from '@/app/api/admin/access/route'
import { usePeople, type People } from '@/components/admin/access'
import { AccessPersonPage } from '@/components/admin/AccessPerson'
import type { AvailableFeature } from '@/lib/feature-access'
import { areasText, grantableAreas, type Permission, type PermissionDraft } from '@/lib/permissions'
import { matchesSearch } from '@/lib/search'

/** What is not saved yet, by member. */
export type PermissionDrafts = Readonly<Record<string, PermissionDraft>>

const count = (n: number) => n.toLocaleString('en-US')

/**
 * Everybody, and what one of them may administer (FT-0408). Both lists are closed until they are asked for, and members come a page at a time; a search
 * looks through all of them and shows its results at once. Beside it is the chosen person, or who administers which area. On a narrow panel the person
 * takes the place of the list. The list stays mounted, so it is as it was when somebody comes back.
 */
export function AccessPeople({ status, drafts, onDrafts, member, onOpen, onFeature, onChanged }: {
  status: AccessStatus; drafts: PermissionDrafts; onDrafts: (next: (drafts: PermissionDrafts) => PermissionDrafts) => void
  /** The person whose page is open. */ member: string | null; onOpen: (member: string | null) => void; onFeature: (feature: AvailableFeature) => void; onChanged: () => Promise<void>
}) {
  const [text, setText] = useState('')
  const [open, setOpen] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const last = useRef<string | null>(null)
  const searching = text.trim() !== ''
  const found = usePeople(text, open || searching)
  // Back from a person: the focus goes to their row, or to the search when the list that holds it is closed.
  useEffect(() => {
    if (member) { last.current = member; return }
    if (!last.current) return
    const row = list.current?.querySelector<HTMLElement>(`[data-person="${last.current}"]`)
    ;(row && !row.closest('[hidden]') ? row : list.current?.querySelector<HTMLElement>('input'))?.focus()
    last.current = null
  }, [member])

  const roles = new Map([...status.administrators.map((one) => [one.id, 'Full administrator'] as const), ...status.people.map((one) => [one.id, areasText(one.permissions.map(({ permission }) => permission)) || 'Administrator'] as const)])
  const administrators: AccessPerson[] = [...status.administrators, ...status.people]
  const matching = administrators.filter((one) => matchesSearch([one.name, one.username], text))
  const members = (found.people ?? []).filter(({ id }) => !roles.has(id))
  // What an earlier text found is no answer to this one.
  const answered = found.people !== null && found.text === text.trim()
  const matchingMembers = Math.max(0, found.total - matching.length)
  const row = (person: AccessPerson) => <PersonRow key={person.id} person={person} meta={roles.get(person.id) ?? (person.username ? `@${person.username}` : '')} draft={person.id in drafts} current={person.id === member} onOpen={() => onOpen(person.id)} />
  return (
    <div className="access-people" data-open={member ? '' : undefined} data-searching={searching ? '' : undefined}>
      <div ref={list} className="access-people-list">
        <SearchField label="Search members" value={text} onValueChange={setText} />
        <button type="button" className="access-person-row access-overview-row" aria-current={!member || undefined} onClick={() => onOpen(null)}><span className="access-overview-icon" aria-hidden="true"><LayoutGrid /></span><span>Access by area</span></button>
        {searching ? (
          <>
            {matching.length > 0 && <PeopleGroup title="Administrators" total={matching.length}>{matching.map(row)}</PeopleGroup>}
            {answered && members.length > 0 && <PeopleGroup title="Members" total={matchingMembers}>{members.map(row)}</PeopleGroup>}
            <ListEnd found={found} answered={answered} left={answered ? matchingMembers - members.length : 0} empty={answered && matching.length === 0 && members.length === 0} />
          </>
        ) : (
          <div className="access-people-groups">
            <Disclosure title="Administrators" status={count(administrators.length)}><ul>{administrators.map(row)}</ul></Disclosure>
            <Disclosure title="Members" status={count(Math.max(0, status.accounts - administrators.length))} open={open} onOpenChange={setOpen}>
              <ul>{answered && members.map(row)}</ul>
              <ListEnd found={found} answered={answered} left={answered ? matchingMembers - members.length : 0} empty={answered && members.length === 0 && matchingMembers === 0} />
            </Disclosure>
          </div>
        )}
      </div>
      <div className="access-people-detail">
        {member ? <AccessPersonPage key={member} id={member} status={status} drafts={drafts} onDrafts={onDrafts} onBack={() => onOpen(null)} onFeature={onFeature} onChanged={onChanged} /> : <AreaOverview status={status} onOpen={onOpen} />}
      </div>
    </div>
  )
}

const PeopleGroup = ({ title, total, children }: { title: string; total: number; children: ReactNode }) => (
  <section className="access-group" aria-label={title}><h3>{title}<span>{count(total)}</span></h3><ul>{children}</ul></section>
)

/** Under a list of members: what is on its way, what went wrong, and the next page. */
function ListEnd({ found, answered, left, empty }: { found: People; answered: boolean; left: number; empty: boolean }) {
  if (found.error) return <p role="alert" className="settings-error">{found.error} <Button type="button" variant="link" onClick={found.more}>Try again</Button></p>
  if (!answered) return <p role="status" className="access-empty">Loading members…</p>
  if (empty) return <p role="status" className="access-empty">No members found.</p>
  return left > 0 ? <Button type="button" variant="outline" className="access-more" loading={found.loading} onClick={found.more}>Show more<span className="text-muted-foreground">{count(left)} left</span></Button> : null
}

function PersonRow({ person, meta, draft, current, onOpen }: { person: AccessPerson; meta: string; draft: boolean; current: boolean; onOpen: () => void }) {
  return (
    <li>
      <button type="button" className="access-person-row" data-person={person.id} aria-current={current || undefined} onClick={onOpen}>
        <Avatar name={person.name} url={person.avatar_url} size={36} className="text-xs" />
        <span>{person.name}<small>{[!person.active && 'Suspended', meta].filter(Boolean).join(' · ')}</small></span>
        {draft && <Badge variant="warning">Unsaved</Badge>}
      </button>
    </li>
  )
}

/** The other way round: for each area who manages it, and who has its additional permission. */
function AreaOverview({ status, onOpen }: { status: AccessStatus; onOpen: (member: string) => void }) {
  const having = (permission: Permission | undefined) => {
    const people = status.people.filter((person) => person.permissions.some((held) => held.permission === permission))
    return people.length === 0 ? <span className="text-muted-foreground">No one</span> : (
      <ul className="access-holders">{people.map((person) => <li key={person.id}><button type="button" onClick={() => onOpen(person.id)}><Avatar name={person.name} url={person.avatar_url} size={24} className="text-[0.625rem]" />{person.name}{!person.active && ' (suspended)'}</button></li>)}</ul>
    )
  }
  return (
    <section className="access-section" aria-labelledby="access-areas">
      <h3 id="access-areas">Access by area</h3>
      <div className="access-areas" role="table" aria-labelledby="access-areas">
        <div role="row"><span role="columnheader">Area</span><span role="columnheader">Can manage</span><span role="columnheader">Additional permission</span></div>
        {grantableAreas(status.grantable).map(({ id, label, manage, stronger }) => (
          <div role="row" key={id}>
            <span role="rowheader">{label}</span>
            <div role="cell" data-label="Can manage">{having(manage.permission)}</div>
            {stronger ? <div role="cell" data-label={stronger.short}><small>{stronger.short}</small>{having(stronger.permission)}</div> : <div role="cell" data-none=""><span className="sr-only">None for this area</span></div>}
          </div>
        ))}
      </div>
      <p className="admin-card-lede">Full administrators have access to every area.</p>
    </section>
  )
}

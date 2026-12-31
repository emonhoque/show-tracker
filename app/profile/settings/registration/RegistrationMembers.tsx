'use client'

import Link from '@/components/PressLink'
import { useRouter, useSearchParams } from 'next/navigation'
import { registrationTabHref, settingsHref } from '@/lib/settings-sections'
import { useActionState, useState, startTransition } from 'react'
import { Ban, ClipboardCheck, History, KeyRound, Mail, MoreHorizontal, RotateCcw, Search, Trash2, Undo2, UserMinus } from 'lucide-react'
import { Avatar } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button, IconButton } from '@/components/ui/button'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Disclosure } from '@/components/ui/disclosure'
import { useToast } from '@/components/ui/toast'
import { NativeSelect } from '@/components/ui/select'
import { SearchField } from '@/components/ui/search-field'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { AdminRecordsLoading } from '@/components/AdminWorkspace'
import { matchesSearch } from '@/lib/search'
import type { MemberOrder, MemberPage } from './members.server'
import { loadMembersForSearch } from './actions'
import { MemberAccountDialog, type AccountStep, type AccountTarget } from './MemberAccountDialog'
import type { DeletionFeedback } from './account-actions'
import { RemoveMemberDialog, type RemovalTarget } from './RemoveMemberDialog'
import { MemberHistoryDialog, type HistoryTarget } from './MemberHistoryDialog'
import { formatAdminDate, formatAdminTimestamp } from '@/lib/admin-time'
import '@/app/profile/invitations/admin/invitations-admin.css'
import './appeals.css'

// MAINT-19D: a compact member directory. The same fields as before (name, role, joined, last sign-in, last active (FT-0416), sign-in methods,
// email verification), read through an administrator-only RPC. Each other member has their historical records and access, and what a
// full administrator decides about the account (V2.3.7). Each member shows their profile photo (FT-0031), or initials. Search and the role filter read every page first.

const providerLabels = { email: 'Email', google: 'Google', discord: 'Discord' }
type Role = 'admin' | 'member'
const ROLE_LABELS: Record<Role, string> = { admin: 'Administrators', member: 'Members' }
type Status = 'review' | 'suspended' | 'leaving' | 'deleting'
const STATUS_LABELS: Record<Status, string> = { review: 'Needs review', suspended: 'Suspended', leaving: 'Leaving', deleting: 'To be deleted' }
const ORDER_LABELS: Record<MemberOrder, string> = { joined: 'Newest members first', recent: 'Last active first', longest_ago: 'Longest away first' }
type Member = MemberPage['members'][number]
const statusesOf = ({ condition }: Member): Status[] => [
  ...(condition?.deletion?.held ? ['review' as const] : []),
  ...(condition?.suspended_at ? ['suspended' as const] : []),
  ...(condition?.deletion ? [condition.deletion.by_member ? 'leaving' as const : 'deleting' as const] : []),
]

/** What an account is beside its role. Suspended, leaving by choice, and an administrator's deletion look and read differently. */
function Condition({ condition }: { condition: Member['condition'] }) {
  if (!condition) return null
  const { deletion } = condition
  return (
    <>
      {condition.suspended_at && <Badge variant="danger">Suspended</Badge>}
      {deletion && <Badge variant="warning">{deletion.failed ? 'Deletion failed, tried again daily' : deletion.held ? 'Deletion on hold: needs review' : deletion.waits ? 'Deletion on hold' : `${deletion.by_member ? 'Leaving' : 'To be deleted'} ${formatAdminDate(deletion.due_at)}`}</Badge>}
      {condition.appeal && <Link href={`${settingsHref('registration')}?tab=appeals`} className="settings-text-link">Appeal</Link>}
      {condition.joined && <Badge variant="neutral">Joined to another account</Badge>}
    </>
  )
}

function When({ value }: { value: string }) {
  const full = formatAdminTimestamp(value)
  return (
    <time dateTime={value} title={full}>
      <span aria-hidden="true">{formatAdminDate(value)}</span>
      <span className="sr-only">{full}</span>
    </time>
  )
}

export function RegistrationMembers({ list, page, pageSize, order = 'joined', plannedDeletion = false, feedback = [] }: {
  list: MemberPage | null
  page: number
  pageSize: number
  order?: MemberOrder
  /** Deletion after 14 days is turned on. Until then a member can only be removed at once, as before. */
  plannedDeletion?: boolean
  feedback?: DeletionFeedback
}) {
  const search = useSearchParams()
  const router = useRouter()
  const { showToast } = useToast()
  const [removal, setRemoval] = useState<RemovalTarget | null>(null)
  const [history, setHistory] = useState<HistoryTarget | null>(null)
  const [removedIds, setRemovedIds] = useState<ReadonlySet<string>>(new Set())
  const [query, setQuery] = useState('')
  const [roles, setRoles] = useState<ReadonlySet<Role>>(new Set())
  const [statuses, setStatuses] = useState<ReadonlySet<Status>>(new Set())
  const [account, setAccount] = useState<AccountTarget | null>(null)
  const [searchPage, setSearchPage] = useState(1)
  const [searchList, loadSearchList, loading] = useActionState(loadMembersForSearch, null)
  const searching = query.trim().length > 0 || roles.size > 0 || statuses.size > 0
  const allMembers = page === 1 && list && !list.has_more ? list.members : searchList?.members
  const matches = searching ? allMembers?.filter((member) =>
    (!query.trim() || matchesSearch([member.display_name], query)) &&
    (roles.size === 0 || roles.has(member.is_admin ? 'admin' : 'member')) &&
    (statuses.size === 0 || statusesOf(member).some((status) => statuses.has(status)))) : undefined
  const currentPage = searching ? searchPage : page
  const visible = <T extends { id: string }>(rows: T[]) => rows.filter((member) => !removedIds.has(member.id))
  const members = searching ? matches && visible(matches).slice((searchPage - 1) * pageSize, searchPage * pageSize) : list && visible(list.members)
  const hasMore = searching ? Boolean(matches && matches.length > searchPage * pageSize) : list?.has_more

  function memberRemoved(target: RemovalTarget, details: { photoNotDeleted: boolean }) {
    setRemovedIds((ids) => new Set(ids).add(target.id))
    setRemoval(null)
    showToast({
      title: 'Member removed',
      description: `${target.display_name} was removed. Their historical attendance stays in the show history.${details.photoNotDeleted ? ' Their profile photo file could not be deleted automatically.' : ''}`,
      type: 'success',
    })
    router.refresh()
    // The row that opened the dialog is gone, so focus would fall back to the page. Put it on the search field of the same list.
    requestAnimationFrame(() => document.querySelector<HTMLElement>('#members input')?.focus())
  }

  function runSearchLoad() {
    startTransition(() => loadSearchList(order))
  }

  function needAll() {
    if (!allMembers && !searchList && !loading) runSearchLoad()
  }

  /** Another order is another page of the list, read again from the start. */
  function changeOrder(next: string) {
    const query = new URLSearchParams(search)
    if (next === 'joined') query.delete('order')
    else query.set('order', next)
    router.replace(registrationTabHref('members', query, 1), { scroll: false })
  }

  function updateQuery(value: string) {
    setQuery(value)
    setSearchPage(1)
    if (value.trim()) needAll()
  }

  function toggleRole(role: Role) {
    const next = new Set(roles)
    if (!next.delete(role)) next.add(role)
    setRoles(next)
    setSearchPage(1)
    if (next.size > 0) needAll()
  }

  function toggleStatus(status: Status) {
    const next = new Set(statuses)
    if (!next.delete(status)) next.add(status)
    setStatuses(next)
    setSearchPage(1)
    if (next.size > 0) needAll()
  }

  function decided(title: string, emailed: boolean, note?: string) {
    setAccount(null)
    showToast({ title, description: emailed ? note : ['The email to them could not be sent.', note].filter(Boolean).join(' '), type: emailed ? 'success' : 'error' })
    router.refresh()
    if (searchList) runSearchLoad() // what the search found is a copy of its own
  }

  const decide = (member: Member, step: AccountStep) => setAccount({ step, id: member.id, name: member.display_name, username: member.username,
    ...(member.condition?.deletion && { deletion: { byMember: member.condition.deletion.by_member, held: member.condition.deletion.held ?? null, locked: member.condition.deletion.locked === true } }) })

  return (
    <section id="members" aria-labelledby="registration-members" className="member-directory min-w-0">
      <h3 id="registration-members" className="sr-only">Members</h3>
      {!list ? (
        <ErrorState title="Could not load members" description="Reload this page to try again." />
      ) : (
        <>
          <SearchField label="Search members" placeholder="Search by name" value={query} onValueChange={updateQuery} />
          <div className="admin-filter-toolbar">
            <ChipGroup label="Filter by role">
              {(Object.keys(ROLE_LABELS) as Role[]).map((role) => (
                <FilterChip key={role} selected={roles.has(role)} onClick={() => toggleRole(role)}>{ROLE_LABELS[role]}</FilterChip>
              ))}
            </ChipGroup>
            <ChipGroup label="Filter by status">
              {(Object.keys(STATUS_LABELS) as Status[]).map((status) => (
                <FilterChip key={status} selected={statuses.has(status)} onClick={() => toggleStatus(status)}>{STATUS_LABELS[status]}</FilterChip>
              ))}
            </ChipGroup>
            <NativeSelect aria-label="Order of the members" value={order} onChange={(event) => changeOrder(event.target.value)}>
              {(Object.keys(ORDER_LABELS) as MemberOrder[]).map((value) => <option key={value} value={value}>{ORDER_LABELS[value]}</option>)}
            </NativeSelect>
          </div>
          {matches && <p role="status" className="member-directory-count">{matches.length} {matches.length === 1 ? 'match' : 'matches'}</p>}
          {searching && loading ? (
            <AdminRecordsLoading label="Searching members" />
          ) : searching && searchList?.error ? (
            <ErrorState title="Could not search members" description={searchList.error} onRetry={runSearchLoad} />
          ) : searching && matches?.length === 0 ? (
            <EmptyState plain icon={Search} title="No matching members" description="Try a different name, role or status." />
          ) : members?.length === 0 ? (
            <p className="text-sm text-muted-foreground">No members on this page.</p>
          ) : members && (
            <div className="member-table">
              <div className="member-table-head" aria-hidden="true">
                <span>Member</span><span>Joined</span><span>Last active</span><span>Last sign-in</span><span>Sign-in methods</span><span>Email</span><span className="sr-only">Actions</span>
              </div>
              <ul className="member-rows">
                {members.map((member) => (
                  <li key={member.id} className="member-row" data-member-id={member.id}>
                    <div className="member-row-identity">
                      <Avatar name={member.display_name} url={member.avatar_url} size={36} className="text-xs" />
                      <div className="min-w-0">
                        <h4 className="member-row-name">{member.display_name}</h4>
                        <p className="member-row-role">
                          <span className="sr-only">Role </span>
                          {member.is_admin ? <Badge variant="info">Administrator</Badge> : <span>Member</span>}
                          <Condition condition={member.condition} />
                        </p>
                      </div>
                    </div>
                    <p className="member-row-cell"><span className="member-row-label">Joined </span><When value={member.joined_at} /></p>
                    <p className="member-row-cell">
                      <span className="member-row-label">Last active </span>
                      {member.last_active_at ? <When value={member.last_active_at} /> : 'Not recorded yet'}
                    </p>
                    <p className="member-row-cell">
                      <span className="member-row-label">Last sign-in </span>
                      {member.last_sign_in_at ? <When value={member.last_sign_in_at} /> : 'No sign-in recorded'}
                    </p>
                    <p className="member-row-cell">
                      <span className="member-row-label">Sign-in methods </span>
                      {member.providers.map((provider) => providerLabels[provider]).join(', ') || 'None recorded'}
                    </p>
                    <p className="member-row-cell">
                      <span className="member-row-label">Email </span>
                      {member.email_verified ? 'Verified' : <Badge variant="warning">Awaiting verification</Badge>}
                    </p>
                    <div className="member-row-actions">
                      {member.is_self ? <span className="invitation-action-spacer" aria-hidden="true" /> : (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <IconButton type="button" variant="outline" label={`More actions for ${member.display_name}`} data-member-actions={member.id}>
                              <MoreHorizontal aria-hidden="true" />
                            </IconButton>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onSelect={() => setHistory({ id: member.id, display_name: member.display_name })}>
                              <History aria-hidden="true" />Historical records…
                            </DropdownMenuItem>
                            {!member.is_admin && (
                              <DropdownMenuItem asChild><Link href={`/profile/settings/admin/access?tab=people&member=${member.id}`}><KeyRound aria-hidden="true" />Access…</Link></DropdownMenuItem>
                            )}
                            {!member.condition?.suspended_at && !member.condition?.joined && (
                              <DropdownMenuItem onSelect={() => decide(member, 'reset')}><Mail aria-hidden="true" />Send password reset email…</DropdownMenuItem>
                            )}
                            {!member.is_admin && !member.condition?.joined && (member.condition?.suspended_at
                              ? <DropdownMenuItem onSelect={() => decide(member, 'lift')}><RotateCcw aria-hidden="true" />Lift suspension…</DropdownMenuItem>
                              : <DropdownMenuItem onSelect={() => decide(member, 'suspend')}><Ban aria-hidden="true" />Suspend…</DropdownMenuItem>)}
                            {member.condition?.deletion?.held && !member.condition.deletion.waits && (
                              <DropdownMenuItem onSelect={() => decide(member, 'release')}><ClipboardCheck aria-hidden="true" />Review deletion…</DropdownMenuItem>
                            )}
                            {member.condition?.deletion && !member.condition.deletion.by_member && (
                              <DropdownMenuItem onSelect={() => decide(member, 'stop')}><Undo2 aria-hidden="true" />Stop deletion…</DropdownMenuItem>
                            )}
                            {member.condition?.deletion?.by_member && (member.condition.suspended_at || member.condition.deletion.locked) && (
                              <DropdownMenuItem onSelect={() => decide(member, 'stop_for_member')}><Undo2 aria-hidden="true" />Stop deletion at their request…</DropdownMenuItem>
                            )}
                            {plannedDeletion ? !member.is_admin && !member.condition?.joined && !member.condition?.deletion && (
                              <DropdownMenuItem variant="destructive" onSelect={() => decide(member, 'delete')}><Trash2 aria-hidden="true" />Delete account…</DropdownMenuItem>
                            ) : (
                              <DropdownMenuItem variant="destructive" onSelect={() => setRemoval({ id: member.id, display_name: member.display_name, username: member.username })}>
                                <UserMinus aria-hidden="true" />Remove member…
                              </DropdownMenuItem>
                            )}
                            {member.is_admin && <DropdownMenuLabel className="max-w-60 text-xs font-normal text-muted-foreground">Administrators can’t be suspended{plannedDeletion ? ' or deleted' : ''}. Their role has to be removed first.</DropdownMenuLabel>}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <MemberHistoryDialog target={history} onClose={() => setHistory(null)} />
          {account && <MemberAccountDialog target={account} onClose={() => setAccount(null)} onDone={decided} />}
          <RemoveMemberDialog target={removal} onClose={() => setRemoval(null)} onRemoved={memberRemoved} onRefresh={() => router.refresh()} />
          {(currentPage > 1 || hasMore) && (
            <nav aria-label="Member pages" className="flex flex-wrap items-center gap-3">
              {currentPage > 1 && (searching
                ? <Button variant="outline" onClick={() => setSearchPage(searchPage - 1)}>Previous</Button>
                : <Button asChild variant="outline"><Link href={registrationTabHref('members', search, page - 1)} scroll={false}>Previous</Link></Button>)}
              <span className="text-sm text-muted-foreground">Page {currentPage}</span>
              {hasMore && (searching
                ? <Button variant="outline" onClick={() => setSearchPage(searchPage + 1)}>Next</Button>
                : <Button asChild variant="outline"><Link href={registrationTabHref('members', search, page + 1)} scroll={false}>Next</Link></Button>)}
            </nav>
          )}
          {feedback.length > 0 && (
            <Disclosure title="Why members left" summary={`${feedback.length} ${feedback.length === 1 ? 'answer' : 'answers'}, without names`}>
              <ul className="member-feedback">{feedback.map(({ id, feedback: text }) => <li key={id}>{text}</li>)}</ul>
            </Disclosure>
          )}
        </>
      )}
    </section>
  )
}

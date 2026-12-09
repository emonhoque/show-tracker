'use client'

import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { registrationTabHref } from '@/lib/settings-sections'
import { useActionState, useState, startTransition } from 'react'
import { Search } from 'lucide-react'
import { Avatar } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import { SearchField } from '@/components/ui/search-field'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { AdminRecordsLoading } from '@/components/AdminWorkspace'
import { matchesSearch } from '@/lib/search'
import type { MemberPage } from './members.server'
import { loadMembersForSearch } from './actions'
import { formatAdminDate, formatAdminTimestamp } from '@/lib/admin-time'
import '@/app/my-profile/invitations/admin/invitations-admin.css'

// MAINT-19D: a compact member directory. The same fields as before (name, role, joined, last sign-in, sign-in methods,
// email verification), read through the existing administrator-only RPC; no member administration is added. The RPC
// returns no avatar, so members show the shared initials avatar. Search and the role filter read every page first.

const providerLabels = { email: 'Email', google: 'Google', discord: 'Discord' }
type Role = 'admin' | 'member'
const ROLE_LABELS: Record<Role, string> = { admin: 'Administrators', member: 'Members' }

function When({ value }: { value: string }) {
  const full = formatAdminTimestamp(value)
  return (
    <time dateTime={value} title={full}>
      <span aria-hidden="true">{formatAdminDate(value)}</span>
      <span className="sr-only">{full}</span>
    </time>
  )
}

export function RegistrationMembers({ list, page, pageSize }: {
  list: MemberPage | null
  page: number
  pageSize: number
}) {
  const search = useSearchParams()
  const [query, setQuery] = useState('')
  const [roles, setRoles] = useState<ReadonlySet<Role>>(new Set())
  const [searchPage, setSearchPage] = useState(1)
  const [searchList, loadSearchList, loading] = useActionState(loadMembersForSearch, null)
  const searching = query.trim().length > 0 || roles.size > 0
  const allMembers = page === 1 && list && !list.has_more ? list.members : searchList?.members
  const matches = searching ? allMembers?.filter((member) =>
    (!query.trim() || matchesSearch([member.display_name], query)) &&
    (roles.size === 0 || roles.has(member.is_admin ? 'admin' : 'member'))) : undefined
  const currentPage = searching ? searchPage : page
  const members = searching ? matches?.slice((searchPage - 1) * pageSize, searchPage * pageSize) : list?.members
  const hasMore = searching ? Boolean(matches && matches.length > searchPage * pageSize) : list?.has_more

  function runSearchLoad() {
    startTransition(() => loadSearchList())
  }

  function needAll() {
    if (!allMembers && !searchList && !loading) runSearchLoad()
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
          </div>
          {matches && <p role="status" className="member-directory-count">{matches.length} {matches.length === 1 ? 'match' : 'matches'}</p>}
          {searching && loading ? (
            <AdminRecordsLoading label="Searching members" />
          ) : searching && searchList?.error ? (
            <ErrorState title="Could not search members" description={searchList.error} onRetry={runSearchLoad} />
          ) : searching && matches?.length === 0 ? (
            <EmptyState icon={Search} title="No matching members" description="Try a different name or role." />
          ) : members?.length === 0 ? (
            <p className="text-sm text-muted-foreground">No members on this page.</p>
          ) : members && (
            <div className="member-table">
              <div className="member-table-head" aria-hidden="true">
                <span>Member</span><span>Joined</span><span>Last sign-in</span><span>Sign-in methods</span><span>Email</span>
              </div>
              <ul className="member-rows">
                {members.map((member, index) => (
                  <li key={`${member.joined_at}-${index}`} className="member-row">
                    <div className="member-row-identity">
                      <Avatar name={member.display_name} url={null} size={36} className="text-xs" />
                      <div className="min-w-0">
                        <h4 className="member-row-name">{member.display_name}</h4>
                        <p className="member-row-role">
                          <span className="sr-only">Role </span>
                          {member.is_admin ? <Badge variant="info">Administrator</Badge> : <span>Member</span>}
                        </p>
                      </div>
                    </div>
                    <p className="member-row-cell"><span className="member-row-label">Joined </span><When value={member.joined_at} /></p>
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
                  </li>
                ))}
              </ul>
            </div>
          )}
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
        </>
      )}
    </section>
  )
}

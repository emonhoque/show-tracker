'use client'

import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { settingsHref } from '@/lib/settings-sections'
import { useActionState, useState, startTransition } from 'react'
import { Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { SearchField } from '@/components/ui/search-field'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { AdminRecordsLoading } from '@/components/AdminWorkspace'
import { matchesSearch } from '@/lib/search'
import type { MemberPage } from './members.server'
import { loadMembersForSearch } from './actions'
import { formatAdminTimestamp } from '@/lib/admin-time'

const providerLabels = { email: 'Email', google: 'Google', discord: 'Discord' }

function pageHref(page: number, search: string) {
  const query = new URLSearchParams(search)
  if (page === 1) query.delete('page')
  else query.set('page', String(page))
  return settingsHref('registration') + (query.size ? `?${query}` : '') + '#members'
}

export function RegistrationMembers({ list, page, pageSize }: {
  list: MemberPage | null
  page: number
  pageSize: number
}) {
  const search = useSearchParams()
  const [query, setQuery] = useState('')
  const [searchPage, setSearchPage] = useState(1)
  const [searchList, loadSearchList, loading] = useActionState(loadMembersForSearch, null)
  const searching = query.trim().length > 0
  const allMembers = page === 1 && list && !list.has_more ? list.members : searchList?.members
  const matches = searching ? allMembers?.filter((member) => matchesSearch([member.display_name], query)) : undefined
  const currentPage = searching ? searchPage : page
  const members = searching ? matches?.slice((searchPage - 1) * pageSize, searchPage * pageSize) : list?.members
  const hasMore = searching ? Boolean(matches && matches.length > searchPage * pageSize) : list?.has_more

  function runSearchLoad() {
    startTransition(() => loadSearchList())
  }

  function updateQuery(value: string) {
    setQuery(value)
    setSearchPage(1)
    if (value.trim() && !allMembers && !searchList && !loading) runSearchLoad()
  }

  return (
    <section id="members" aria-labelledby="registration-members" className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 id="registration-members" className="text-lg font-semibold">Members</h3>
        {matches && <p role="status" className="text-sm tabular-nums text-muted-foreground">{matches.length} {matches.length === 1 ? 'match' : 'matches'}</p>}
      </div>
      {!list ? (
        <ErrorState title="Could not load members" description="Reload this page to try again." />
      ) : (
        <>
          <SearchField label="Search members" placeholder="Search by name" value={query} onValueChange={updateQuery} />
          {searching && loading ? (
            <AdminRecordsLoading label="Searching members" />
          ) : searching && searchList?.error ? (
            <ErrorState title="Could not search members" description={searchList.error} onRetry={runSearchLoad} />
          ) : searching && matches?.length === 0 ? (
            <EmptyState icon={Search} title="No matching members" description="Try a different name." />
          ) : members?.length === 0 ? (
            <p className="text-sm text-muted-foreground">No members on this page.</p>
          ) : members && (
              <ul className="divide-y divide-border">
                {members.map((member, index) => (
                  <li key={`${member.joined_at}-${index}`} className="space-y-2 py-4">
                    <h4 className="font-semibold wrap-anywhere">{member.display_name}</h4>
                    <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-3">
                      <div><dt className="text-muted-foreground">Role</dt><dd>{member.is_admin ? 'Administrator' : 'Member'}</dd></div>
                      <div><dt className="text-muted-foreground">Joined</dt><dd><time dateTime={member.joined_at}>{formatAdminTimestamp(member.joined_at)}</time></dd></div>
                      <div>
                        <dt className="text-muted-foreground">Last sign-in</dt>
                        <dd>{member.last_sign_in_at
                          ? <time dateTime={member.last_sign_in_at}>{formatAdminTimestamp(member.last_sign_in_at)}</time>
                          : 'No sign-in recorded'}</dd>
                      </div>
                      <div><dt className="text-muted-foreground">Sign-in methods</dt><dd>{member.providers.map((provider) => providerLabels[provider]).join(', ') || 'None recorded'}</dd></div>
                      <div><dt className="text-muted-foreground">Email</dt><dd>{member.email_verified ? 'Verified' : 'Awaiting verification'}</dd></div>
                    </dl>
                  </li>
                ))}
              </ul>
          )}
          {(currentPage > 1 || hasMore) && (
            <nav aria-label="Member pages" className="flex flex-wrap items-center gap-3">
              {currentPage > 1 && (searching
                ? <Button variant="outline" onClick={() => setSearchPage(searchPage - 1)}>Previous</Button>
                : <Button asChild variant="outline"><Link href={pageHref(page - 1, search.toString())}>Previous</Link></Button>)}
              <span className="text-sm text-muted-foreground">Page {currentPage}</span>
              {hasMore && (searching
                ? <Button variant="outline" onClick={() => setSearchPage(searchPage + 1)}>Next</Button>
                : <Button asChild variant="outline"><Link href={pageHref(page + 1, search.toString())}>Next</Link></Button>)}
            </nav>
          )}
        </>
      )}
    </section>
  )
}

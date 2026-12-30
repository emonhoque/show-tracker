'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { Plus } from 'lucide-react'
import { InvitationWorkspace, useInvitationRecords } from '@/app/profile/invitations/admin/InvitationsAdmin'
import { AdminWorkspaceLayout } from '@/components/AdminWorkspace'
import { Button } from '@/components/ui/button'
import { FigureGroup } from '@/components/ui/figure-group'
import { ErrorState } from '@/components/ui/state-panel'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { registrationTabHref, registrationTabs, type RegistrationTab } from '@/lib/settings-sections'

const labels = { overview: 'Overview', invitations: 'Invitations', members: 'Members', appeals: 'Appeals' }

export function RegistrationMembersTabs({ tab, policy, memberCount, members, appeals, openAppeals }: {
  tab: RegistrationTab
  policy?: ReactNode
  memberCount?: ReactNode
  members?: ReactNode
  /** The Appeals tab, and how many are open, for its label on every tab. */
  appeals?: ReactNode
  openAppeals?: ReactNode
}) {
  const router = useRouter()
  const search = useSearchParams()
  const invitationsTab = useRef<HTMLButtonElement>(null)
  const [visitedInvitations, setVisitedInvitations] = useState(tab === 'invitations')
  // MAINT-19D: Overview's Invite a member opens the Invitations tab with its invite dialog.
  const [inviteRequest, setInviteRequest] = useState(0)
  if (tab === 'invitations' && !visitedInvitations) setVisitedInvitations(true)
  const records = useInvitationRecords(tab === 'overview' || tab === 'invitations')

  useEffect(() => {
    if (tab !== 'overview' || search.has('tab')) return
    function openMemberBookmark() {
      if (window.location.hash === '#members') router.replace(registrationTabHref('members', search), { scroll: false })
    }
    openMemberBookmark()
    window.addEventListener('hashchange', openMemberBookmark)
    return () => window.removeEventListener('hashchange', openMemberBookmark)
  }, [router, search, tab])

  function navigate(next: RegistrationTab) {
    if (next !== tab) router.push(registrationTabHref(next, search), { scroll: false })
  }

  const countStatus = records.loadFailed ? 'Unavailable' : records.loading ? 'Loading…' : null

  return (
    <AdminWorkspaceLayout section="registration" title="Registration & Members" description="Choose who can join, send invitations and look after members.">
      <Tabs value={tab} onValueChange={(value) => navigate(value as RegistrationTab)} activationMode="manual" className="gap-5">
        <TabsList aria-label="Registration & Members" className="w-full sm:w-fit">
          {registrationTabs.map((id) => (
            <TabsTrigger key={id} ref={id === 'invitations' ? invitationsTab : undefined} value={id} className="px-2 sm:px-3.5">
              {labels[id]}{id === 'appeals' && openAppeals}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="overview">
          <div className="mb-5 grid gap-3 border-b border-border pb-5">
            <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
              <FigureGroup className="grow basis-full sm:basis-0" figures={[
                { label: 'Members', value: memberCount },
                { label: 'Invitations', value: countStatus ?? records.invitations.length, text: countStatus !== null },
                { label: 'Pending invitations', value: countStatus ?? records.pendingCount, text: countStatus !== null },
              ]} />
              <Button type="button" variant="outline" onClick={() => { invitationsTab.current?.focus(); setInviteRequest((n) => n + 1); navigate('invitations') }}>
                <Plus aria-hidden="true" />Invite a member
              </Button>
            </div>
            {records.loadFailed && <ErrorState title="Could not load invitation counts" onRetry={() => void records.fetchInvitations()} />}
          </div>
          <div className="max-w-2xl">{policy}</div>
        </TabsContent>
        {/* Keep creation state mounted so the one-time signup link survives a tab switch. */}
        <TabsContent value="invitations" forceMount hidden={tab !== 'invitations'}>
          {visitedInvitations && <InvitationWorkspace records={records} inviteRequest={inviteRequest} />}
        </TabsContent>
        <TabsContent value="members">{members}</TabsContent>
        <TabsContent value="appeals">{appeals}</TabsContent>
      </Tabs>
    </AdminWorkspaceLayout>
  )
}

'use client'

import { useState, type ReactNode } from 'react'
import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { AppearancePicker } from '@/components/AppearancePicker'
import { AttendanceNameSettings } from '@/components/AttendanceNameSettings'
import { CommunityProfileSettings } from '@/components/CommunityProfileSettings'
import type { EditableProfile } from '@/components/EditProfileDialog'
import { ExpenseVisibilitySettings } from '@/components/ExpenseVisibilitySettings'
import { ProfileShell } from '@/components/ProfileShell'
import { AccountSettings } from '@/components/settings/AccountSettings'
import { AdminLinks } from '@/components/settings/AdminLinks'
import { CalendarSettings } from '@/components/settings/CalendarSettings'
import { LegalSettingsLinks } from '@/components/settings/LegalSettingsLinks'
import { useSettingsFocus, useSettingsSection, useUnsavedGuard } from '@/components/settings/navigation'
import { SettingsLayout, SettingsPanel } from '@/components/settings/SettingsLayout'
import { Card } from '@/components/ui/card'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { ErrorState } from '@/components/ui/state-panel'
import { NotificationSettings } from '@/components/notifications/NotificationSettings'
import { memberPath } from '@/lib/entities'
import { useIsClient } from '@/lib/hooks/browser-state'
import { useOwnProfile } from '@/lib/hooks/use-own-profile'
import { defaultSettingsSection, isAdministrationSection, type SettingsSection } from '@/lib/settings-sections'

interface Profile extends EditableProfile {
  id: string
  is_admin: boolean
  username: string | null
  bio: string | null
}

export default function SettingsWorkspace({ children }: { children?: ReactNode }) {
  const mounted = useIsClient()
  const { profile, setProfile, loadFailed, retry } = useOwnProfile<Profile>()
  const ready = mounted ? profile : null
  const { section, navigate } = useSettingsSection(ready ? ready.is_admin : null)
  const [communityUnsaved, setCommunityUnsaved] = useState(false)
  const { pending, leave, stay } = useUnsavedGuard(communityUnsaved)
  useSettingsFocus(section)

  // A category is mounted when first opened and then stays mounted, hidden, so switching never drops what was typed.
  const shown = section ?? defaultSettingsSection
  const administration = isAdministrationSection(shown)
  const [opened, setOpened] = useState<readonly SettingsSection[]>(administration ? [] : [shown])
  if (!administration && !opened.includes(shown)) setOpened([...opened, shown])

  const needsProfile = (content: (profile: Profile) => ReactNode) => {
    if (ready) return content(ready)
    if (loadFailed) return <ErrorState title="Your profile could not be loaded" description="Check your connection and try again." onRetry={retry} />
    return (
      <div className="settings-skeleton" role="status" aria-label="Loading your profile">
        <Skeleton className="h-14 rounded-card" />
        <Skeleton className="h-10 rounded-control" />
      </div>
    )
  }

  const panel = (id: SettingsSection) => {
    switch (id) {
      case 'account':
        return (
          <SettingsPanel section={id} title="Account"
            action={ready && (
              <Link href={memberPath({ userId: ready.id, username: ready.username })} className="settings-inline-link">
                View profile<ChevronRight aria-hidden="true" className="size-4" />
              </Link>
            )}>
            {needsProfile((own) => (
              <AccountSettings profile={own} unsaved={communityUnsaved}
                onKeepEditing={() => document.querySelector<HTMLElement>('.settings-editor input, .settings-editor textarea')?.focus()}
                onSaved={(updated) => setProfile((previous) => previous ? { ...previous, ...updated } : previous)}>
                <CommunityProfileSettings username={own.username} bio={own.bio} onDirtyChange={setCommunityUnsaved}
                  onSaved={(change) => setProfile((previous) => previous ? { ...previous, ...change } : previous)} />
              </AccountSettings>
            ))}
          </SettingsPanel>
        )
      case 'appearance':
        // The picker brings its own heading and sync status.
        return (
          <section aria-labelledby="appearance-heading">
            <Card className="settings-card settings-appearance">
              <AppearancePicker />
            </Card>
          </section>
        )
      case 'notifications':
        return (
          <SettingsPanel section={id} title="Notifications" description="Choose what Show Tracker tells you about, where, and when. Nothing is sent to a device until you turn it on there.">
            {needsProfile(() => <NotificationSettings />)}
          </SettingsPanel>
        )
      case 'privacy':
        return (
          <SettingsPanel section={id} title="Privacy" description="What you see of your own spending, whether your name can appear on show artwork and in Discord reminders, and how Show Tracker handles your information.">
            {needsProfile(() => <><ExpenseVisibilitySettings /><AttendanceNameSettings /></>)}
            <LegalSettingsLinks />
          </SettingsPanel>
        )
      case 'calendar':
        return (
          <SettingsPanel section={id} title="Calendar" description="Subscribe in Apple Calendar, Google Calendar or Outlook, and your Going shows stay in your calendar without adding them one by one.">
            {needsProfile(() => <CalendarSettings />)}
          </SettingsPanel>
        )
      case 'administration':
        return (
          <SettingsPanel section={id} title="Administration" description="Manage shows, artists, releases, venues and groups, members and badges, and check integrations, data health and changes.">
            {needsProfile((own) => (own.is_admin ? <AdminLinks /> : null))}
          </SettingsPanel>
        )
    }
  }

  return (
    <ProfileShell title="Settings" mainClassName="settings-main">
      <SettingsLayout section={section} showAdministration={ready?.is_admin === true}
        unsaved={communityUnsaved ? ['account'] : []} onNavigate={navigate}>
        {opened.map((id) => <div key={id} hidden={id !== shown}>{panel(id)}</div>)}
        {/* Keep the route slot rendered so Next can process leaf redirects and errors even for directory routes.
            Each administrative leaf authorizes its server content before this client workspace receives it. */}
        <div hidden={!administration}>{children}</div>
      </SettingsLayout>

      <ConfirmDialog
        open={pending}
        onOpenChange={(open) => { if (!open) stay() }}
        title="Discard unsaved changes?"
        description="Your profile has changes that are not saved."
        confirmLabel="Discard changes"
        cancelLabel="Keep editing"
        onConfirm={leave}
      />
    </ProfileShell>
  )
}

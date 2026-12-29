'use client'

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Palette } from 'lucide-react'
import { AppearancePicker } from '@/components/AppearancePicker'
import { AttendanceNameSettings } from '@/components/AttendanceNameSettings'
import { CommunityProfileSettings } from '@/components/CommunityProfileSettings'
import { MyCorrections } from '@/components/corrections/MyCorrections'
import type { EditableProfile } from '@/components/EditProfileDialog'
import { ExpenseVisibilitySettings } from '@/components/ExpenseVisibilitySettings'
import { useFeature } from '@/components/features/FeatureVisibility'
import { ProfileShell } from '@/components/ProfileShell'
import { ReturnScroll } from '@/components/ReturnScroll'
import { AccountSettings } from '@/components/settings/AccountSettings'
import { AdminLinks } from '@/components/settings/AdminLinks'
import { CalendarSettings } from '@/components/settings/CalendarSettings'
import { FeatureSettings } from '@/components/settings/FeatureSettings'
import { LegalSettingsLinks } from '@/components/settings/LegalSettingsLinks'
import { settingsTitleId, useSettingsFocus, useSettingsSection } from '@/components/settings/navigation'
import { useUnsavedGuard } from '@/lib/hooks/use-unsaved-guard'
import { isSettingsPath } from '@/lib/settings-sections'
import { SettingsBoard } from '@/components/settings/SettingsBoard'
import { useSettingsFacts } from '@/components/settings/useSettingsFacts'
import { SettingsTitleActions } from '@/components/AdminWorkspace'
import { SettingsLayout, SettingsPanel, settingsTitleBar } from '@/components/settings/SettingsLayout'
import { Card } from '@/components/ui/card'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { ErrorState } from '@/components/ui/state-panel'
import { NotificationSettings } from '@/components/notifications/NotificationSettings'
import { OfflineSettings } from '@/components/offline/OfflineSettings'
import { LaunchSettings } from '@/components/companion/LaunchSettings'
import { LinkSettings } from '@/components/settings/LinkSettings'
import { AppInfoSettings } from '@/components/settings/AppInfoSettings'
import { InstallSettings } from '@/components/install/InstallSettings'
import { ReplayIntroduction } from '@/components/introduction/ReplayIntroduction'
import { useIsClient } from '@/lib/hooks/browser-state'
import { useCalendarSubscription } from '@/lib/hooks/use-calendar-subscription'
import { useOwnProfile } from '@/lib/hooks/use-own-profile'
import { useOpensDrawn } from '@/lib/page-answers'
import { NO_ACCESS, profileAccess } from '@/lib/permissions'
import { startSettingsDrafts } from '@/lib/settings-drafts-browser'
import { defaultSettingsSection, isAdministrationSection, type SettingsSection } from '@/lib/settings-sections'

interface Profile extends EditableProfile {
  id: string
  is_admin: boolean
  permissions?: readonly string[]
  username: string | null
  bio: string | null
}

export default function SettingsWorkspace({ children }: { children?: ReactNode }) {
  const mounted = useIsClient()
  // The hidden amounts are about spending and merch prices: with both features hidden there is nothing to choose (FT-0384).
  const spending = useFeature('spending'), merch = useFeature('merch'), amounts = spending || merch
  const { profile, setProfile, loadFailed, retry } = useOwnProfile<Profile>()
  const ready = mounted ? profile : null
  // The Board is drawn with the page. The editors wait for the browser.
  const listed = useOpensDrawn() ? profile : null
  const access = useMemo(() => profileAccess(profile), [profile])
  const { section, navigate } = useSettingsSection(ready ? access : null)
  const [communityUnsaved, setCommunityUnsaved] = useState(false)
  const unsaved: SettingsSection[] = communityUnsaved ? ['account'] : []
  const { pending, leave, stay } = useUnsavedGuard(communityUnsaved, isSettingsPath)
  useSettingsFocus(section)
  const [titleActions, setTitleActions] = useState<HTMLElement | null>(null)
  const facts = useSettingsFacts({ enabled: ready !== null && section === null, elsewhere: section !== null })
  // One subscription for the Board's switch and the Calendar page, so a link turned on there can be copied here.
  const calendar = useCalendarSubscription(section === null || section === 'calendar')
  // FT-0263: drafts of another account or past their time are dropped when Settings opens, and a sign-out in another tab empties this tab's.
  const accountId = ready?.id
  useEffect(() => (accountId ? startSettingsDrafts(accountId) : undefined), [accountId])

  // A category is mounted when first opened and then stays mounted, hidden, so switching never drops what was typed.
  const shown = section ?? defaultSettingsSection
  const administration = isAdministrationSection(shown)
  const [opened, setOpened] = useState<readonly SettingsSection[]>(administration ? [] : [shown])
  if (!administration && !opened.includes(shown)) setOpened([...opened, shown])

  /** `tall` holds a screen's height while the profile loads, so what follows the section is not pushed down when it arrives. */
  const needsProfile = (content: (profile: Profile) => ReactNode, tall = false) => {
    if (ready) return content(ready)
    if (loadFailed) return <ErrorState title="Your profile could not be loaded" description="Check your connection and try again." onRetry={retry} />
    return (
      <div className={tall ? 'settings-skeleton settings-skeleton-tall' : 'settings-skeleton'} role="status" aria-label="Loading your profile">
        <Skeleton className="h-14 rounded-card" />
        <Skeleton className="h-10 rounded-control" />
      </div>
    )
  }

  const panel = (id: SettingsSection) => {
    switch (id) {
      case 'account':
        return (
          <SettingsPanel section={id} title="Account">
            {needsProfile((own) => (
              <AccountSettings profile={own} unsaved={communityUnsaved}
                onKeepEditing={() => document.querySelector<HTMLElement>('.settings-editor input, .settings-editor textarea')?.focus()}
                onSaved={(updated) => setProfile((previous) => previous ? { ...previous, ...updated } : previous)}>
                <CommunityProfileSettings username={own.username} bio={own.bio} accountId={own.id} onDirtyChange={setCommunityUnsaved}
                  onSaved={(change) => setProfile((previous) => previous ? { ...previous, ...change } : previous)} />
              </AccountSettings>
            ), true)}
          </SettingsPanel>
        )
      case 'appearance':
        // The picker brings its own heading and sync status.
        return (
          <section aria-labelledby="appearance-heading">
            <Card className="settings-card settings-card-flat settings-appearance">
              <AppearancePicker icon={<Palette />} />
            </Card>
          </section>
        )
      case 'notifications':
        return (
          <SettingsPanel section={id} title="Notifications" description="Choose what Show Tracker tells you about, and when. Nothing reaches a device until you turn it on there.">
            {/* Reads nothing from the profile: shown at once, not after /api/profile answers. */}
            <NotificationSettings />
          </SettingsPanel>
        )
      case 'privacy':
        return (
          <SettingsPanel section={id} title="Privacy" description={amounts ? 'Who sees your spending and your name.' : 'Who sees your name.'}>
            {amounts && <ExpenseVisibilitySettings />}
            <AttendanceNameSettings />
            <LegalSettingsLinks />
          </SettingsPanel>
        )
      case 'calendar':
        return (
          <SettingsPanel section={id} title="Calendar" description="Keep your Going shows in Apple Calendar, Google Calendar or Outlook.">
            <CalendarSettings subscription={calendar} />
          </SettingsPanel>
        )
      case 'offline':
        // This device only: needs no profile, and works when the profile cannot load.
        return (
          <SettingsPanel section={id} title="This app" description="What this device keeps for when there’s no signal, and how the app opens here.">
            <OfflineSettings />
            <LaunchSettings />
            <div className="settings-group">
              <InstallSettings />
              <ReplayIntroduction />
            </div>
            <AppInfoSettings />
          </SettingsPanel>
        )
      case 'features':
        return (
          <SettingsPanel section={id} title="Features" description="Hide what you don’t use. Nothing is deleted, and it all comes back when you turn it on again.">
            <FeatureSettings />
            <LinkSettings />
          </SettingsPanel>
        )
      case 'your-corrections':
        return (
          <SettingsPanel section={id} title="Your corrections" description="What you reported as wrong, and what became of it.">
            <MyCorrections />
          </SettingsPanel>
        )
      case 'administration':
        return (
          <SettingsPanel section={id} title="Administration" description={access?.administrator ? 'Manage shows, members and badges, and check integrations and data.' : 'What you look after for everybody.'}>
            {needsProfile(() => <AdminLinks access={access} />)}
          </SettingsPanel>
        )
    }
  }

  return (
    <ProfileShell {...settingsTitleBar(section, access)} titleId={settingsTitleId} kind="settings"
      actions={administration && <div ref={setTitleActions} />} mainClassName="settings-main">
      {/* The administration pages remember their own place, with their search and filters. */}
      {!administration && <ReturnScroll key={section ?? 'menu'} pageKey={`settings:${section ?? 'menu'}`} />}
      <SettingsLayout section={section} access={profile ? access : loadFailed ? NO_ACCESS : null} onNavigate={navigate}
        board={<SettingsBoard profile={listed} onRetryProfile={loadFailed ? retry : undefined} access={listed ? access : null}
          unsaved={unsaved} facts={facts} calendar={calendar} onNavigate={navigate} />}>
        {opened.map((id) => <div key={id} hidden={id !== shown}>{panel(id)}</div>)}
        {/* Keep the route slot rendered so Next can process leaf redirects and errors even for directory routes.
            Each administrative leaf authorizes its server content before this client workspace receives it. */}
        <SettingsTitleActions.Provider value={titleActions}><div hidden={!administration}>{children}</div></SettingsTitleActions.Provider>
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

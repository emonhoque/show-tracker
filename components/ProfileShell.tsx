import type { ReactNode } from 'react'
import { BackToProfile } from '@/components/profile/BackToProfile'
import { ProfileTabs } from '@/components/ProfileTabs'
import { PageTitleBar } from '@/components/ui/page-title-bar'
import './profile-shell.css'

/**
 * Shared chrome of the member's own pages, at the same content width Shows and Music use (FT-0374).
 *
 *   root      the Profile page. Below 760px it opens on the member's masthead and the section list, with no bar above them.
 *   section   a section. Below 760px a bar with the way back to the Profile page and the section's name; from 760px the
 *             tabs, whose active tab names the page, so the h1 is then only for assistive technology.
 *   settings  Settings and Administration: a title bar at every width and no tabs. `back` is off while a category is open on
 *             a phone, where the category has its own way back.
 */
export function ProfileShell({ title, kind = 'section', back = true, mainClassName, children }: {
  title: string
  kind?: 'root' | 'section' | 'settings'
  back?: boolean
  mainClassName?: string
  children: ReactNode
}) {
  return (
    <main id="main-content" tabIndex={-1} className="profile-page" data-kind={kind}>
      {kind === 'root' ? <h1 className="sr-only">{title}</h1>
        : <PageTitleBar title={title} leading={back ? <BackToProfile /> : undefined} className="profile-title-bar" />}
      {kind !== 'settings' && <ProfileTabs />}
      <div className={mainClassName ?? 'profile-main'}>
        {children}
      </div>
    </main>
  )
}

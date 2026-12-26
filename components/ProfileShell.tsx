import type { ReactNode } from 'react'
import { BackToParent, type ParentPage } from '@/components/profile/BackToParent'
import { ProfileTabs } from '@/components/ProfileTabs'
import { PageTitleBar } from '@/components/ui/page-title-bar'
import './profile-shell.css'

const PROFILE: ParentPage = { href: '/profile', label: 'Profile' }

/**
 * Shared chrome of the member's own pages, at the same content width Shows and Music use (FT-0374).
 *
 *   root      the Profile page. Below 760px it opens on the member's masthead and the section list, with no bar above them.
 *   section   a section. Below 760px a bar with the way back to the Profile page and the section's name; from 760px the
 *             tabs, whose active tab names the page, so the h1 is then only for assistive technology.
 *   settings  Settings and Administration: a title bar at every width and no tabs. It names the open page and leads back to its
 *             `parent`. Where another heading names the page from 760px, `wide` gives the bar its name and its way back there.
 */
export function ProfileShell({ title, wide, titleId, kind = 'section', parent = PROFILE, actions, mainClassName, children }: {
  title: string
  /** The title and the way back from 760px, where they are not `title` and `parent`. */
  wide?: { title: string; parent: ParentPage }
  /** Makes the heading a target for focus. */
  titleId?: string
  kind?: 'root' | 'section' | 'settings'
  /** The page this one belongs to. */
  parent?: ParentPage
  actions?: ReactNode
  mainClassName?: string
  children: ReactNode
}) {
  return (
    <main id="main-content" tabIndex={-1} className="profile-page" data-kind={kind}>
      {kind === 'root' ? <h1 className="sr-only">{title}</h1>
        : <PageTitleBar title={wide ? <ResponsiveTitle title={title} wideTitle={wide.title} /> : title} titleId={titleId}
            leading={wide ? <ResponsiveBack parent={parent} wideParent={wide.parent} /> : <BackToParent {...parent} />} actions={actions} className="profile-title-bar" />}
      {kind !== 'settings' && <ProfileTabs />}
      <div className={mainClassName ?? 'profile-main'}>
        {children}
      </div>
    </main>
  )
}

/** Both names are in the document and CSS shows one, so the server's page is right at every width before any script runs. */
export function ResponsiveTitle({ title, wideTitle }: { title: string; wideTitle: string }) {
  return <><span className="profile-title-narrow">{title}</span><span className="profile-title-wide">{wideTitle}</span></>
}

/** The same for the way back, where it leads to another page at each width. */
export function ResponsiveBack({ parent, wideParent }: { parent: ParentPage; wideParent: ParentPage }) {
  return <><span className="profile-back-narrow"><BackToParent {...parent} /></span><span className="profile-back-wide"><BackToParent {...wideParent} /></span></>
}

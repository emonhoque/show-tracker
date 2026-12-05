import type { ReactNode } from 'react'
import { ProfileTabs } from '@/components/ProfileTabs'
import './profile-shell.css'

interface ProfileShellProps {
  title: string
  mainClassName?: string
  children: ReactNode
}

/**
 * Shared chrome for the five primary Profile subsections (My Shows, Merch,
 * Badges, Recap, Settings): the subsection tabs are the sticky mobile
 * header (the active tab already labels the page, so there's no separate
 * visible title), at the same desktop content width Shows/Music use.
 * Nested admin/detail pages (e.g. badges/admin, invitations/admin) don't
 * use this -- they keep their own PageHeader with a back arrow.
 */
export function ProfileShell({ title, mainClassName, children }: ProfileShellProps) {
  return (
    <main id="main-content" tabIndex={-1} className="profile-page">
      <h1 className="sr-only">{title}</h1>
      <ProfileTabs />
      <div className={mainClassName ?? 'profile-main'}>
        {children}
      </div>
    </main>
  )
}

import type { ReactNode } from 'react'
import Image from 'next/image'
import { ProfileTabs } from '@/components/ProfileTabs'
import './profile-shell.css'

interface ProfileIdentity {
  displayName: string
  avatarUrl: string | null
  isAdmin?: boolean
}

interface ProfileShellProps {
  title: string
  primaryAction?: ReactNode
  identity?: ProfileIdentity
  mainClassName?: string
  children: ReactNode
}

/**
 * Shared chrome for the five primary Profile subsections (My Shows, Merch,
 * Badges, Recap, Settings): sticky mobile page-header + non-sticky
 * subsection tabs, at the same desktop content width Shows/Music use.
 * Nested admin/detail pages (e.g. badges/admin, invitations/admin) don't
 * use this -- they keep their own PageHeader with a back arrow.
 */
export function ProfileShell({ title, primaryAction, identity, mainClassName, children }: ProfileShellProps) {
  return (
    <main className="profile-page">
      <header className="profile-heading app-page-header">
        <h1 className="text-2xl font-headline">{title}</h1>
        {primaryAction}
      </header>
      <ProfileTabs />
      {identity && (
        <section className="profile-identity" aria-label="Your account">
          <span className="profile-identity-avatar" aria-hidden="true">
            {identity.avatarUrl ? (
              <Image src={identity.avatarUrl} alt="" width={40} height={40} />
            ) : (
              identity.displayName.charAt(0).toUpperCase()
            )}
          </span>
          <span className="profile-identity-name">{identity.displayName}</span>
          {identity.isAdmin && <span className="profile-identity-badge">Admin</span>}
        </section>
      )}
      <div className={mainClassName ?? 'profile-main'}>
        {children}
      </div>
    </main>
  )
}

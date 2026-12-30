'use client'

import type { ReactNode } from 'react'
import Link from '@/components/PressLink'
import { Bell, CalendarDays, CircleUserRound, Layers, Lock, MessageCircleWarning, Palette, ShieldCheck, Smartphone, type LucideIcon } from 'lucide-react'
import { useOpenCorrections } from '@/components/corrections/useOpenCorrections'
import { Card } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { administrationIcons } from '@/components/settings/admin-icons'
import type { ParentPage } from '@/components/profile/BackToParent'
import { useMediaQuery } from '@/lib/hooks/browser-state'
import { NO_ACCESS, type AdminAccess } from '@/lib/permissions'
import { administrationByGroup, administrationFor, administrationSections, defaultSettingsSection, isAdministrationSection, settingsHref, settingsSections, type SettingsSection } from '@/lib/settings-sections'
import './settings.css'

/** From this width the pages of Administration have their sidebar (matches settings.css). */
export const settingsSidebarQuery = '(min-width: 760px)'

const icons: Record<(typeof settingsSections)[number]['id'], LucideIcon> = {
  account: CircleUserRound,
  appearance: Palette,
  notifications: Bell,
  privacy: Lock,
  calendar: CalendarDays,
  offline: Smartphone,
  features: Layers,
  'your-corrections': MessageCircleWarning,
  administration: ShieldCheck,
}

/**
 * The Settings frame. It opens on the Board (FT-0387), whose tiles each open one section as a page of its own, at every width.
 * Administration is a place of its own beside the member's sections: from 760px its pages have a sidebar with nothing but its three
 * categories, below that its directory lists them. The workspace and unsaved editors stay mounted through all of it, and through a resize.
 */
export function SettingsLayout({ section, board, access, onNavigate, children }: {
  /** The section in the URL, or null for the Board. */
  section: SettingsSection | null
  board: ReactNode
  /** What the member may administer. null while nobody knows yet: the sidebar's place is then held, without naming anything of it. */
  access: AdminAccess | null
  onNavigate: (section: SettingsSection | null) => void
  children: ReactNode
}) {
  const adminPage = isAdministrationSection(section)
  const groups = administrationByGroup(access ?? NO_ACCESS)
  // The server cannot know the width, so it sends the sidebar with every page of Administration and CSS shows it from 760px: a wide screen
  // has it in its first picture. The directory's address has it too until a phone's browser says it is narrow; a wide one leaves it at once.
  const wide = useMediaQuery(settingsSidebarQuery, true)
  const sidebar = adminPage || (section === 'administration' && wide)
  const waiting = useOpenCorrections(access, sidebar)

  return (
    <div className="settings" data-view={!section ? 'board' : section === 'administration' || adminPage ? 'administration' : 'section'}>
      {!section && board}
      {/* The directory lists the same destinations, so only the pages have the sidebar. Its category headings are labels (MAINT-22, 22E). */}
      {sidebar && access === null && <Card className="settings-nav" aria-hidden="true"><Skeleton className="h-96 rounded-control" /></Card>}
      {sidebar && groups.length > 0 && <Card className="settings-nav">
        <nav aria-label="Administration">
          {groups.map((group) => (
            <div key={group.id} role="group" aria-labelledby={`settings-admin-group-${group.id}`} className="settings-admin-group">
              <p id={`settings-admin-group-${group.id}`} className="settings-admin-group-label">{group.label}</p>
              <ul>
                {group.sections.map(({ id, href, label }) => {
                  const Icon = administrationIcons[id]
                  return (
                    <li key={id}>
                      <Link href={href} prefetch={false} className="settings-row settings-nav-link" data-section={id}
                        aria-current={section === id ? 'page' : undefined}
                        onNavigate={(event) => { event.preventDefault(); onNavigate(id) }}>
                        <span className="settings-row-icon" aria-hidden="true"><Icon /></span>
                        <span className="settings-row-label">{label}</span>
                        {id === 'corrections' && Boolean(waiting) && <Badge variant="info">{waiting}<span className="sr-only"> open</span></Badge>}
                      </Link>
                    </li>
                  )
                })}
              </ul>
            </div>
          ))}
        </nav>
      </Card>}

      <div className="settings-content" data-section={section ?? defaultSettingsSection}>
        {children}
      </div>
    </div>
  )
}

/**
 * The title bar of a Settings page: its name, and the page it was opened from. From 760px the sidebar and the page's own heading name an
 * administration page, so the bar names Administration and leads out of it, to the Board.
 */
export function settingsTitleBar(section: SettingsSection | null, access: AdminAccess | null = null): { title: string; parent?: ParentPage; wide?: { title: string; parent: ParentPage } } {
  if (!section) return { title: 'Settings' }
  const { label } = [...settingsSections, ...administrationSections].find(({ id }) => id === section)!
  // The tabs and member pages of Registration & Members are history entries of their own.
  const ownHistory = section === 'registration'
  const board: ParentPage = { href: settingsHref(null), label: 'Settings', prefetch: false }
  if (!isAdministrationSection(section)) return { title: label, parent: board }
  // Somebody with a single entry has no directory: their tile in Settings leads straight here.
  if (access && administrationFor(access).length === 1) return { title: label, parent: { ...board, ownHistory } }
  return {
    title: label,
    parent: { href: settingsHref('administration'), label: 'Administration', prefetch: false, ownHistory },
    wide: { title: 'Administration', parent: { ...board, ownHistory } },
  }
}

/** One category: a single surface with a heading (in Administration from 760px; elsewhere the title bar has it), a short description and the category's own controls. */
export function SettingsPanel({ section, title, description, action, children }: {
  section: SettingsSection
  title: string
  description?: ReactNode
  action?: ReactNode
  children: ReactNode
}) {
  const headingId = `${section}-heading`
  const Icon = isAdministrationSection(section) ? administrationIcons[section] : icons[section]
  return (
    <section aria-labelledby={headingId}>
      <Card className={section === 'administration' ? 'settings-card' : 'settings-card settings-card-flat'}>
        <header className="settings-header">
          <span className="settings-header-icon" aria-hidden="true"><Icon /></span>
          <div className="settings-header-text">
            <h2 id={headingId} className="settings-heading" tabIndex={-1}>{title}</h2>
            {description && <p className="settings-description">{description}</p>}
          </div>
          {action}
        </header>
        {children}
      </Card>
    </section>
  )
}

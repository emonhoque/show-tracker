'use client'

import { useState, type ReactNode } from 'react'
import Link from '@/components/PressLink'
import { Bell, CalendarDays, ChevronDown, ChevronRight, CircleUserRound, CloudDownload, Layers, Lock, Palette, ShieldCheck, type LucideIcon } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { useMediaQuery } from '@/lib/hooks/browser-state'
import { administrationIcons } from '@/components/settings/admin-icons'
import type { ParentPage } from '@/components/profile/BackToParent'
import { administrationByGroup, administrationSections, defaultSettingsSection, isAdministrationSection, settingsHref, settingsSections, type SettingsSection } from '@/lib/settings-sections'
import './settings.css'

/** From this width the directory is a sidebar beside the open category (matches settings.css). */
export const settingsSidebarQuery = '(min-width: 760px)'

const icons: Record<(typeof settingsSections)[number]['id'], LucideIcon> = {
  account: CircleUserRound,
  appearance: Palette,
  notifications: Bell,
  privacy: Lock,
  calendar: CalendarDays,
  offline: CloudDownload,
  features: Layers,
  administration: ShieldCheck,
}

/**
 * The Settings frame (MAINT-08.3). One category list serves both layouts: a sidebar beside the open category from
 * 760px, and below that a directory whose rows open one category view; the page's title bar then names it and leads back. Only the Administration
 * control changes with the media query; the workspace and unsaved editors stay mounted through a resize.
 */
export function SettingsLayout({ section, showAdministration, unsaved, summaries, onNavigate, children }: {
  /** The category in the URL, or null for the directory (the first category beside the sidebar). */
  section: SettingsSection | null
  showAdministration: boolean
  /** Categories holding input that has not been saved. */
  unsaved?: readonly SettingsSection[]
  /** What is saved now, per category; a category without one keeps its fixed description. */
  summaries?: Partial<Record<SettingsSection, string>>
  onNavigate: (section: SettingsSection | null) => void
  children: ReactNode
}) {
  const sidebar = useMediaQuery(settingsSidebarQuery)
  const current = section ?? (sidebar ? defaultSettingsSection : null)
  const adminSelected = isAdministrationSection(section)
  const [expanded, setExpanded] = useState(adminSelected)
  const [previousSection, setPreviousSection] = useState(section)
  if (section !== previousSection) {
    setPreviousSection(section)
    if (adminSelected) setExpanded(true)
  }

  return (
    <div className="settings" data-view={section ? 'category' : 'directory'}>
      <Card className="settings-nav">
        <nav aria-label="Settings categories">
          <ul>
            {settingsSections.filter((entry) => showAdministration || !('adminOnly' in entry)).map(({ id, label, summary }) => {
              const Icon = icons[id]
              return (
                <li key={id}>
                  {id === 'administration' && sidebar ? (
                    <Button variant="ghost" className="settings-row settings-nav-link settings-admin-toggle"
                      aria-expanded={expanded} aria-controls="settings-admin-navigation" onClick={() => setExpanded(!expanded)}>
                      <span className="settings-row-icon" aria-hidden="true"><Icon /></span>
                      <span className="settings-row-label">Administration</span>
                      <ChevronDown aria-hidden="true" className={`settings-row-chevron ${expanded ? 'rotate-180' : ''}`} />
                    </Button>
                  ) : (
                    <Link href={settingsHref(id)} prefetch={false} className="settings-row settings-nav-link" data-section={id}
                      aria-current={current === id ? 'page' : undefined}
                      onNavigate={(event) => { event.preventDefault(); onNavigate(id) }}>
                      <span className="settings-row-icon" aria-hidden="true"><Icon /></span>
                      <span className="settings-row-text">
                        <span className="settings-row-label">{label}</span>
                        <span className="settings-row-desc">{summaries?.[id] ?? <span className="settings-row-fallback">{summary}</span>}</span>
                      </span>
                      {unsaved?.includes(id) && <Badge variant="warning">Unsaved</Badge>}
                      <ChevronRight aria-hidden="true" className="settings-row-chevron" />
                    </Link>
                  )}
                  {id === 'administration' && sidebar && (
                    // MAINT-22 (22E): three fixed categories under the one collapsible Administration control. Their
                    // headings are labels only; nothing inside collapses.
                    <div id="settings-admin-navigation" className="settings-admin-children" hidden={!expanded}>
                      {administrationByGroup().map((group) => (
                        <div key={group.id} role="group" aria-labelledby={`settings-admin-group-${group.id}`} className="settings-admin-group">
                          <p id={`settings-admin-group-${group.id}`} className="settings-admin-group-label">{group.label}</p>
                          <ul>
                            {group.sections.map((entry) => {
                              const EntryIcon = administrationIcons[entry.id]
                              return (
                                <li key={entry.id}>
                                  <Link href={entry.href} prefetch={false} className="settings-row settings-nav-link" data-section={entry.id}
                                    aria-current={current === entry.id ? 'page' : undefined}
                                    onNavigate={(event) => { event.preventDefault(); onNavigate(entry.id) }}>
                                    <span className="settings-row-icon" aria-hidden="true"><EntryIcon /></span>
                                    <span className="settings-row-label">{entry.label}</span>
                                  </Link>
                                </li>
                              )
                            })}
                          </ul>
                        </div>
                      ))}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        </nav>
      </Card>

      <div className="settings-content" data-section={section ?? defaultSettingsSection}>
        {children}
      </div>
    </div>
  )
}

/** The title bar of a Settings page below 760px: its name in the directory, and the page it was listed on. */
export function settingsTitleBar(section: SettingsSection | null): { title: string; parent?: ParentPage } {
  if (!section) return { title: 'Settings' }
  const { label } = [...settingsSections, ...administrationSections].find(({ id }) => id === section)!
  return {
    title: label,
    parent: isAdministrationSection(section)
      // The tabs and member pages of Registration & Members are history entries of their own.
      ? { href: settingsHref('administration'), label: 'Administration', prefetch: false, ownHistory: section === 'registration' }
      : { href: settingsHref(null), label: 'Settings', prefetch: false },
  }
}

/** One category: a single surface with a heading (from 760px; below that the title bar has it), a short description and the category's own controls. */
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

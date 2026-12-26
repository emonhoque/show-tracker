'use client'

import { useState, type ReactNode } from 'react'
import Link from '@/components/PressLink'
import { Bell, CalendarDays, ChevronDown, ChevronRight, CircleUserRound, Layers, Lock, Palette, ShieldCheck, Smartphone, type LucideIcon } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { useMediaQuery } from '@/lib/hooks/browser-state'
import { administrationIcons } from '@/components/settings/admin-icons'
import type { ParentPage } from '@/components/profile/BackToParent'
import { administrationByGroup, administrationSections, defaultSettingsSection, isAdministrationSection, settingsHref, settingsSections, type SettingsSection } from '@/lib/settings-sections'
import './settings.css'

/** From this width Administration has its sidebar (matches settings.css). */
export const settingsSidebarQuery = '(min-width: 760px)'

const icons: Record<(typeof settingsSections)[number]['id'], LucideIcon> = {
  account: CircleUserRound,
  appearance: Palette,
  notifications: Bell,
  privacy: Lock,
  calendar: CalendarDays,
  offline: Smartphone,
  features: Layers,
  administration: ShieldCheck,
}

/**
 * The Settings frame. It opens on the Board (FT-0387), whose tiles each open one section as a page of its own, at every width.
 * Administration keeps the frame of MAINT-08.3: from 760px a sidebar beside the open page, below that a directory page. The workspace
 * and unsaved editors stay mounted through all of it, and through a resize.
 */
export function SettingsLayout({ section, board, showAdministration, unsaved, onNavigate, children }: {
  /** The section in the URL, or null for the Board. */
  section: SettingsSection | null
  board: ReactNode
  showAdministration: boolean
  /** Categories holding input that has not been saved. */
  unsaved?: readonly SettingsSection[]
  onNavigate: (section: SettingsSection | null) => void
  children: ReactNode
}) {
  const sidebar = useMediaQuery(settingsSidebarQuery)
  const adminSelected = isAdministrationSection(section)
  const [expanded, setExpanded] = useState(adminSelected)
  const [previousSection, setPreviousSection] = useState(section)
  if (section !== previousSection) {
    setPreviousSection(section)
    if (adminSelected) setExpanded(true)
  }

  const administration = section === 'administration' || adminSelected

  return (
    <div className="settings" data-view={!section ? 'board' : administration ? 'administration' : 'section'}>
      {!section && board}
      {administration && <Card className="settings-nav">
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
                      aria-current={section === id ? 'page' : undefined}
                      onNavigate={(event) => { event.preventDefault(); onNavigate(id) }}>
                      <span className="settings-row-icon" aria-hidden="true"><Icon /></span>
                      <span className="settings-row-text">
                        <span className="settings-row-label">{label}</span>
                        <span className="settings-row-desc">{summary}</span>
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
                                    aria-current={section === entry.id ? 'page' : undefined}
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
      </Card>}

      <div className="settings-content" data-section={section ?? defaultSettingsSection}>
        {children}
      </div>
    </div>
  )
}

/**
 * The title bar of a Settings page: its name, and the page it was opened from. Administration keeps "Settings" from 760px, where the sidebar
 * and the page's own heading name the page.
 */
export function settingsTitleBar(section: SettingsSection | null): { title: string; wideTitle?: string; parent?: ParentPage } {
  if (!section) return { title: 'Settings' }
  const { label } = [...settingsSections, ...administrationSections].find(({ id }) => id === section)!
  return {
    title: label,
    wideTitle: section === 'administration' || isAdministrationSection(section) ? 'Settings' : undefined,
    parent: isAdministrationSection(section)
      // The tabs and member pages of Registration & Members are history entries of their own.
      ? { href: settingsHref('administration'), label: 'Administration', prefetch: false, ownHistory: section === 'registration' }
      : { href: settingsHref(null), label: 'Settings', prefetch: false },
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

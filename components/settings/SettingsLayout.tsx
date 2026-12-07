'use client'

import { useState, type ReactNode } from 'react'
import Link from 'next/link'
import { ArrowLeft, ChevronDown, ChevronRight, CircleUserRound, Lock, Palette, ShieldCheck, type LucideIcon } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { useMediaQuery } from '@/lib/hooks/browser-state'
import { administrationSections, defaultSettingsSection, isAdministrationSection, settingsHref, settingsSections, type SettingsSection } from '@/lib/settings-sections'
import './settings.css'

/** From this width the directory is a sidebar beside the open category (matches settings.css). */
export const settingsSidebarQuery = '(min-width: 760px)'

const icons: Record<(typeof settingsSections)[number]['id'], LucideIcon> = {
  account: CircleUserRound,
  appearance: Palette,
  privacy: Lock,
  administration: ShieldCheck,
}

/**
 * The Settings frame (MAINT-08.3). One category list serves both layouts: a sidebar beside the open category from
 * 760px, and below that a directory whose rows open one category view with a way back. Only the Administration
 * control changes with the media query; the workspace and unsaved editors stay mounted through a resize.
 */
export function SettingsLayout({ section, showAdministration, unsaved, onNavigate, children }: {
  /** The category in the URL, or null for the directory (the first category beside the sidebar). */
  section: SettingsSection | null
  showAdministration: boolean
  /** Categories holding input that has not been saved. */
  unsaved?: readonly SettingsSection[]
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
  const back = adminSelected ? 'administration' : null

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
                        <span className="settings-row-desc">{summary}</span>
                      </span>
                      {unsaved?.includes(id) && <Badge variant="warning">Unsaved</Badge>}
                      <ChevronRight aria-hidden="true" className="settings-row-chevron" />
                    </Link>
                  )}
                  {id === 'administration' && sidebar && (
                    <ul id="settings-admin-navigation" className="settings-admin-children" hidden={!expanded}>
                      {administrationSections.map((entry) => (
                        <li key={entry.id}>
                          <Link href={entry.href} prefetch={false} className="settings-row settings-nav-link" data-section={entry.id}
                            aria-current={current === entry.id ? 'page' : undefined}
                            onNavigate={(event) => { event.preventDefault(); onNavigate(entry.id) }}>
                            <span className="settings-row-label">{entry.label}</span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              )
            })}
          </ul>
        </nav>
      </Card>

      <div className="settings-content" data-section={section ?? defaultSettingsSection}>
        <Button asChild variant="ghost" className="settings-back">
          <Link href={settingsHref(back)} prefetch={false} onNavigate={(event) => { event.preventDefault(); onNavigate(back) }}>
            <ArrowLeft aria-hidden="true" />{adminSelected ? 'Administration' : 'All settings'}
          </Link>
        </Button>
        {children}
      </div>
    </div>
  )
}

/** One category: a single surface with a heading, a short description and the category's own controls. */
export function SettingsPanel({ section, title, description, action, children }: {
  section: SettingsSection
  title: string
  description?: ReactNode
  action?: ReactNode
  children: ReactNode
}) {
  const headingId = `${section}-heading`
  return (
    <section aria-labelledby={headingId}>
      <Card className="settings-card">
        <header className="settings-header">
          <h2 id={headingId} className="settings-heading" tabIndex={-1}>{title}</h2>
          {action}
          {description && <p className="settings-description">{description}</p>}
        </header>
        {children}
      </Card>
    </section>
  )
}

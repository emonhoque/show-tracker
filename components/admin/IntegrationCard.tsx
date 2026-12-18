import type { ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { Disclosure } from '@/components/ui/disclosure'
import { INTEGRATION_STATE_LABELS, INTEGRATION_STATE_TONES, daysBetween, type IntegrationState } from '@/lib/admin-integrations'
import { formatAdminTimestamp } from '@/lib/admin-time'
import './admin-directories.css'

// The card kit of Integrations & Jobs, shared by its tabs: one card per integration or job with an honest state (taken from
// records that exist), a short lede, facts, and actions. Nothing here shows a secret.

export const environmentLabel = (value: string) =>
  value === 'production' ? 'Production' : value === 'preview' ? 'Preview deployment' : value === 'development' ? 'Development deployment' : 'Local'

/** One integration or job. It starts closed: the header carries its state and one line of what matters; the rest opens on demand. */
export function Card({ title, icon, state, summary, lede, children, actions, defaultOpen = false }: {
  title: string
  icon: ReactNode
  state: IntegrationState
  /** One line shown while closed. */
  summary?: ReactNode
  lede: ReactNode
  children?: ReactNode
  actions?: ReactNode
  defaultOpen?: boolean
}) {
  return (
    <li>
      <Disclosure as="h2" title={title} icon={icon} summary={summary} defaultOpen={defaultOpen}
        status={<Badge variant={INTEGRATION_STATE_TONES[state]}>{INTEGRATION_STATE_LABELS[state]}</Badge>}>
        <p className="admin-card-lede">{lede}</p>
        {children}
        {actions && <div className="admin-card-actions">{actions}</div>}
      </Disclosure>
    </li>
  )
}

export function Facts({ rows }: { rows: Array<[string, ReactNode]> }) {
  return (
    <dl className="admin-facts">
      {rows.map(([term, value]) => (
        <div key={term} className="contents"><dt>{term}</dt><dd>{value}</dd></div>
      ))}
    </dl>
  )
}

export const setLabel = (value: boolean) => (value ? 'Set' : 'Not set')

export function ago(value: string | null, now: string): string {
  if (!value) return 'Never'
  const days = daysBetween(value, now)
  return `${formatAdminTimestamp(value)}${days === null ? '' : days === 0 ? ' (today)' : days === 1 ? ' (1 day ago)' : ` (${days} days ago)`}`
}

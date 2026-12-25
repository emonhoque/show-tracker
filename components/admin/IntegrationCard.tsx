import type { ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { Disclosure } from '@/components/ui/disclosure'
import type { StateFlag } from '@/lib/admin-integrations'
import { adminAgo, formatAdminTimestamp } from '@/lib/admin-time'
import './admin-directories.css'

// The card kit of Integrations & Jobs, shared by its tabs: one card per integration or job with one line of what the
// records say, a short lede, facts, and actions. Nothing here shows a secret. V2.2 UI audit: a label appears only when there is
// something to look at (red for a failure, amber for a warning); anything else is said in ordinary words.

export const environmentLabel = (value: string) =>
  value === 'production' ? 'Production' : value === 'preview' ? 'Preview deployment' : value === 'development' ? 'Development deployment' : 'Local'

/** One integration or job. It starts closed: the header carries one line of what matters, and a label when something needs a look; the rest opens on demand. */
export function Card({ title, icon, flag, summary, lede, children, actions, defaultOpen = false }: {
  title: string
  icon: ReactNode
  flag?: StateFlag | null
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
        status={flag ? <Badge variant={flag.tone}>{flag.label}</Badge> : undefined}>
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
  return value ? `${formatAdminTimestamp(value)} (${adminAgo(value, now)})` : 'Never'
}

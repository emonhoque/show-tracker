'use client'

import { useId, useState, type ElementType, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'
import './disclosure.css'

/**
 * An expandable section: a full-width header that always shows what the section is and, at a glance, how it stands
 * (`summary` line, `status` badge); the body opens on demand. Used where a page holds many sections of which only one
 * is being worked on at a time (Integrations, Discord, Data Management, Notifications, Calendar).
 *
 * The body stays mounted while closed (`hidden`), so a half-typed form survives a collapse. Uncontrolled by default
 * (`defaultOpen`); pass `open` and `onOpenChange` to control it. `as` sets the heading level the page needs.
 */
export function Disclosure({ title, summary, status, icon, defaultOpen = false, open, onOpenChange, as: Heading = 'h3', id, className, children }: {
  title: ReactNode
  /** One short line under the title, visible while closed: the current state in words. */
  summary?: ReactNode
  /** A badge or short text at the end of the header. */
  status?: ReactNode
  icon?: ReactNode
  defaultOpen?: boolean
  open?: boolean
  onOpenChange?: (open: boolean) => void
  as?: ElementType
  id?: string
  className?: string
  children: ReactNode
}) {
  const generated = useId()
  const base = id ?? generated
  const [inner, setInner] = useState(defaultOpen)
  const expanded = open ?? inner
  const toggle = () => {
    if (open === undefined) setInner(!expanded)
    onOpenChange?.(!expanded)
  }
  return (
    <div className={cn('disclosure', className)} data-open={expanded ? 'true' : 'false'} data-has-icon={icon ? 'true' : undefined}>
      <Heading className="disclosure-heading">
        <button type="button" className="disclosure-trigger" id={`${base}-trigger`} aria-expanded={expanded} aria-controls={`${base}-panel`} onClick={toggle}>
          {icon && <span className="disclosure-icon" aria-hidden="true">{icon}</span>}
          <span className="disclosure-text">
            <span className="disclosure-title">{title}</span>
            {summary && <span className="disclosure-summary">{summary}</span>}
          </span>
          {status && <span className="disclosure-status">{status}</span>}
          <ChevronDown aria-hidden="true" className="disclosure-chevron" />
        </button>
      </Heading>
      <div className="disclosure-panel" id={`${base}-panel`} role="region" aria-labelledby={`${base}-trigger`} hidden={!expanded}>
        {children}
      </div>
    </div>
  )
}

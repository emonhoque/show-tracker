import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import './figure-group.css'

export interface Figure {
  label: string
  value: ReactNode
  text?: boolean
}

/**
 * A titled group of concise figures (`h2` heading, `dl` with label first in the DOM and value shown above it,
 * and an optional note). Built from theme tokens with no icons or inner boxes.
 */
export function FigureGroup({
  title,
  figures,
  note,
  live,
  className,
}: {
  title?: string
  figures: readonly Figure[]
  note?: ReactNode
  live?: 'polite' | 'off'
  className?: string
}) {
  return (
    <section className={cn('figure-group', className)} aria-live={live}>
      {title && <h2 className="figure-group-title">{title}</h2>}
      {figures.length > 0 && (
        <dl className="figure-group-list">
          {figures.map((figure) => (
            <div key={figure.label} data-text={figure.text ? '' : undefined}>
              <dt>{figure.label}</dt>
              <dd>{figure.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {note && <p className="figure-group-note">{note}</p>}
    </section>
  )
}

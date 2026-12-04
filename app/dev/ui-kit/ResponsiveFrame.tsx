'use client'

import { useId, useState } from 'react'
import { SegmentedControl } from '@/components/ui/segmented-control'
import type { FrameName } from './frame-names'

const viewports = [
  { value: '390', label: 'Phone 390' },
  { value: '820', label: 'Tablet 820' },
  { value: '1180', label: 'Desktop 1180' },
] as const

type Viewport = (typeof viewports)[number]['value']

/**
 * Embeds one composition (app/dev/ui-kit/frames.tsx) at a fixed viewport width.
 * It is an iframe so the application's real media queries (sticky header under
 * 1024px, toolbar collapse under 760px) respond to the frame width. The frame
 * is same-origin, so it follows the theme chosen at the top of the kit through
 * the shared browser storage.
 */
export function ResponsiveFrame({
  name,
  title,
  description,
  height = 420,
  defaultViewport = '390',
}: {
  name: FrameName
  title: string
  description?: string
  height?: number
  defaultViewport?: Viewport
}) {
  const [viewport, setViewport] = useState<Viewport>(defaultViewport)
  const headingId = useId()
  return (
    <figure className="space-y-2" aria-labelledby={headingId}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <figcaption id={headingId} className="text-xs font-bold tracking-label text-muted-foreground uppercase">{title}</figcaption>
          {description && <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{description}</p>}
        </div>
        <SegmentedControl
          label={`${title} viewport width`}
          value={viewport}
          onValueChange={setViewport}
          options={viewports}
        />
      </div>
      <div className="overflow-x-auto rounded-card border border-border bg-muted/40 p-2">
        <iframe
          key={viewport}
          title={`${title} at ${viewport}px wide`}
          src={`/dev/ui-kit/frame/${name}`}
          loading="lazy"
          style={{ width: `${viewport}px`, height }}
          className="mx-auto block max-w-none rounded-control border border-border bg-background"
        />
      </div>
    </figure>
  )
}

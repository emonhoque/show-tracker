'use client'

import { useId, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { isExperimentalTheme, themeRegistry, type AppearanceMode, type ThemeId } from '@/lib/theme-registry'

const viewports = [
  { value: '390', label: 'Phone 390' },
  { value: '1180', label: 'Desktop 1180' },
] as const

const appearanceSets = [
  { value: 'pair', label: 'Light and Dark' },
  { value: 'system', label: 'System' },
] as const

const modeLabels: Record<AppearanceMode, string> = { light: 'Light', dark: 'Dark', system: 'System' }

/**
 * MAINT-08.1 theme workshop: every registered theme side by side, each frame pinned to one theme and appearance
 * (the theme-workshop composition in frames.tsx). System frames follow this device's colour scheme, so switching
 * the operating system or the browser's emulation flips them all at once.
 */
export function ThemeWorkshop() {
  const [viewport, setViewport] = useState<(typeof viewports)[number]['value']>('390')
  const [appearanceSet, setAppearanceSet] = useState<(typeof appearanceSets)[number]['value']>('pair')
  const headingPrefix = useId()
  const themeIds = Object.keys(themeRegistry) as ThemeId[]
  const modes: AppearanceMode[] = appearanceSet === 'pair' ? ['light', 'dark'] : ['system']

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-4">
        <SegmentedControl label="Workshop frame width" value={viewport} onValueChange={setViewport} options={viewports} />
        <SegmentedControl label="Workshop appearances" value={appearanceSet} onValueChange={setAppearanceSet} options={appearanceSets} />
      </div>
      {themeIds.map((id) => {
        const label = themeRegistry[id].label
        const headingId = `${headingPrefix}-${id}`
        return (
          <section key={id} aria-labelledby={headingId} className="space-y-2">
            <h3 id={headingId} className="flex flex-wrap items-center gap-2 text-base font-bold">
              {label}
              {isExperimentalTheme(id) && <Badge variant="outline">Experimental</Badge>}
            </h3>
            <div className="overflow-x-auto rounded-card border border-border bg-muted/40 p-2">
              <div className="flex w-max gap-3">
                {modes.map((mode) => (
                  <figure key={mode} className="space-y-1.5">
                    <figcaption className="text-xs font-bold tracking-label text-muted-foreground uppercase">
                      {label} · {modeLabels[mode]}
                    </figcaption>
                    <iframe
                      key={viewport}
                      title={`${label}, ${modeLabels[mode]}, ${viewport}px wide`}
                      src={`/dev/ui-kit/frame/theme-workshop?theme=${id}&appearance=${mode}`}
                      loading="lazy"
                      style={{ width: `${viewport}px`, height: 820 }}
                      className="block max-w-none rounded-control ring-1 ring-border"
                    />
                  </figure>
                ))}
              </div>
            </div>
          </section>
        )
      })}
    </div>
  )
}

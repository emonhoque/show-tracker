import { ProgressBar } from '@/components/ui/progress'
import type { ProgressView } from '@/lib/achievements/present'

/**
 * How one achievement's own progress is drawn on each surface (FT-0312). Progress is always one achievement's own count
 * ("68 of 100 shows"), never a share of the collection, so there is no percentage anywhere. `display` is the count in
 * words, a bar, or both; `notStarted` says whether a surface draws it before the member has begun (a card with nothing
 * done stays quiet, the detail says "0 of N"). Changing a surface's presentation is a change to this table.
 */
export type ProgressDisplay = 'both' | 'bar' | 'count'
export type ProgressSurface = 'card' | 'nextUp' | 'detail'

export const PROGRESS_SURFACES: Readonly<Record<ProgressSurface, { display: ProgressDisplay; notStarted: boolean }>> = {
  card: { display: 'both', notStarted: false },
  nextUp: { display: 'both', notStarted: false },
  detail: { display: 'both', notStarted: true },
}

/**
 * The progress of one locked achievement. `prefix` precedes the count ("Next tier: "). With a bar and a count the bar is
 * decoration, as the count states the value; a bar alone carries the count as its accessible name; on the detail the bar
 * also keeps its own name for assistive technology.
 */
export function AchievementProgress({ progress, surface, prefix = '', className }: {
  progress: ProgressView
  surface: ProgressSurface
  prefix?: string
  className?: string
}) {
  const { display, notStarted } = PROGRESS_SURFACES[surface]
  if (progress.current <= 0 && !notStarted) return null
  const text = `${prefix}${progress.text}`
  return (
    <span className={className ? `ach-progress ${className}` : 'ach-progress'} data-surface={surface}>
      {display !== 'count' && (
        <ProgressBar value={progress.current} max={progress.threshold} size="sm"
          {...(display === 'bar' || surface === 'detail' ? { label: text } : { decorative: true })} />
      )}
      {display !== 'bar' && <span className="ach-progress-text">{text}</span>}
    </span>
  )
}

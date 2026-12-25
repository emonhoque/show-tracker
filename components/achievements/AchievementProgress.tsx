import { ProgressBar } from '@/components/ui/progress'
import type { ProgressView } from '@/lib/achievements/present'

/**
 * How one achievement's own progress is written on each surface (FT-0312). Progress is always one achievement's own count
 * ("68 of 100 shows"), never a share of the collection, so there is no percentage anywhere. `bar` draws a bar above the
 * count (a place in the cabinet has the ring around it instead); `notStarted` says whether a surface shows it before the
 * member has begun (a place with nothing done stays quiet, the detail says "0 of N").
 */
export type ProgressSurface = 'place' | 'detail'

export const PROGRESS_SURFACES: Readonly<Record<ProgressSurface, { bar: boolean; notStarted: boolean }>> = {
  place: { bar: false, notStarted: false },
  detail: { bar: true, notStarted: true },
}

/** The progress of one achievement still to earn. The bar is named by the count for assistive technology. */
export function AchievementProgress({ progress, surface }: { progress: ProgressView; surface: ProgressSurface }) {
  const { bar, notStarted } = PROGRESS_SURFACES[surface]
  if (progress.current <= 0 && !notStarted) return null
  return (
    <span className="ach-progress" data-surface={surface}>
      {bar && <ProgressBar value={progress.current} max={progress.threshold} size="sm" label={progress.text} />}
      <span className="ach-progress-text">{progress.text}</span>
    </span>
  )
}

'use client'

import { AchievementMedal } from '@/components/achievements/AchievementMedal'
import { ProgressBar } from '@/components/ui/progress'
import type { NextUpItem } from '@/lib/achievements/present'

/**
 * "Next up" (the Companion's idea of what is coming, applied to the collection): the few achievements the member has
 * started and is closest to earning, each with its own progress. Each opens the same detail as its card in the grid.
 */
export function NextUp({ items, onOpen }: { items: readonly NextUpItem[]; onOpen: (item: NextUpItem) => void }) {
  if (!items.length) return null
  return (
    <section className="ach-section" aria-labelledby="ach-next-heading">
      <div className="ach-section-head">
        <h2 id="ach-next-heading">Next up</h2>
        <p>The ones you are closest to earning.</p>
      </div>
      <ul className="ach-next">
        {items.map((item) => (
          <li key={item.concept.id}>
            <button type="button" className="ach-next-item" aria-haspopup="dialog" onClick={() => onOpen(item)}>
              <AchievementMedal artKey={item.artworkKey} state="locked" size={56} />
              <span className="ach-text">
                <span className="ach-name">{item.name}</span>
                {item.trackName && <span className="ach-meta">{item.trackName}</span>}
                <span className="ach-progress">
                  <ProgressBar value={item.progress.current} max={item.progress.threshold} size="sm" decorative />
                  <span className="ach-progress-text">{item.progress.text}</span>
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

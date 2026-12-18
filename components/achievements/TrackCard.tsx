'use client'

import { AchievementMedal } from '@/components/achievements/AchievementMedal'
import { ProgressBar } from '@/components/ui/progress'
import type { ConceptView } from '@/lib/achievements/present'
import { useMediaQuery } from '@/lib/hooks/browser-state'

/**
 * A milestone track (MAINT-12 §4): the highest earned tier's medal, the track's status in words, every tier as a small
 * medal (earned or locked) and the progress to the next tier. The whole card opens the detail with every tier.
 */
export function TrackCard({ concept, isNew = false, onOpen }: { concept: ConceptView; isNew?: boolean; onOpen: () => void }) {
  const wide = useMediaQuery('(min-width: 640px)')
  const tiers = concept.tiers ?? []
  const earned = tiers.filter((tier) => tier.award).length
  return (
    <button type="button" className="ach-card" data-state={concept.earned ? 'earned' : 'locked'} onClick={onOpen} aria-haspopup="dialog">
      <span className="ach-card-head">
        <AchievementMedal artKey={concept.artworkKey} state={concept.earned ? 'earned' : 'locked'} size={wide ? 96 : 72} />
        <span className="ach-text">
          <span className="ach-name">{concept.name}</span>
          {isNew && <span className="ach-new">New</span>}
          <span className="ach-meta">{concept.status}</span>
          <span className="ach-state" data-earned={earned ? '' : undefined}>{earned} of {tiers.length} tiers</span>
        </span>
      </span>
      {/* The tiers are pictures of the count above; the detail lists them in words. */}
      <span className="ach-tiers" aria-hidden="true">
        {tiers.map((tier) => (
          <AchievementMedal key={tier.key} artKey={tier.key} state={tier.award ? 'earned' : 'locked'} size={40} />
        ))}
      </span>
      {concept.progress && (
        <span className="ach-progress">
          <ProgressBar value={concept.progress.current} max={concept.progress.threshold} size="sm" decorative />
          <span className="ach-progress-text">Next tier: {concept.progress.text}</span>
        </span>
      )}
    </button>
  )
}

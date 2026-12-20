'use client'

import { AchievementMedal } from '@/components/achievements/AchievementMedal'
import { EditionChips } from '@/components/achievements/EditionChips'
import { AchievementProgress } from '@/components/achievements/AchievementProgress'
import type { ConceptView } from '@/lib/achievements/present'
import { useMediaQuery } from '@/lib/hooks/browser-state'

/**
 * One achievement in the browsing grid (MAINT-12 §8): its medal, name, state in words, earned years for a yearly
 * achievement, and progress where it is measurable. The whole card opens the detail.
 */
export function AchievementCard({ concept, isNew = false, onOpen }: { concept: ConceptView; isNew?: boolean; onOpen: () => void }) {
  const wide = useMediaQuery('(min-width: 640px)')
  const tier = concept.tiers ? [...concept.tiers].reverse().find((t) => t.award) : null
  return (
    <button type="button" className="ach-card ach-tile" data-state={concept.earned ? 'earned' : 'locked'} onClick={onOpen} aria-haspopup="dialog">
      <AchievementMedal artKey={concept.artworkKey} state={concept.earned ? 'earned' : 'locked'} size={wide ? 96 : 72} />
      <span className="ach-text">
        <span className="ach-name">{concept.name}</span>
        {isNew && <span className="ach-new">New</span>}
        <span className="ach-state" data-earned={concept.earned ? '' : undefined}>
          {concept.earned ? (tier ? `Earned · ${tier.name}` : concept.earnedThisYear ? 'Earned this year' : 'Earned') : 'Locked'}
        </span>
        {!concept.earned && <span className="ach-meta">{concept.requirement}</span>}
      </span>
      {concept.scope === 'year' && <EditionChips editions={concept.editions} label={`${concept.name}: earned years`} />}
      {concept.progress && <AchievementProgress progress={concept.progress} surface="card" className="w-full" />}
    </button>
  )
}

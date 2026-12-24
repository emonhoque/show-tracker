'use client'

import { useState } from 'react'
import Link from '@/components/PressLink'
import { Check } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Disclosure } from '@/components/ui/disclosure'
import { ProgressBar } from '@/components/ui/progress'
import { SegmentedControl } from '@/components/ui/segmented-control'
import type { ExploreView, GuideState } from '@/lib/explore/progress'
import './explore.css'

export interface GuideRow { key: string; title: string; summary: string; state: GuideState }
export interface CategoryRows { key: string; title: string; explored: number; guides: GuideRow[] }

const STATE_LABEL: Record<GuideState, string | null> = { new: 'New', updated: 'Updated', explored: null, unexplored: null }
const VIEWS = [
  { value: 'all', label: 'All features' },
  { value: 'unexplored', label: 'Unexplored' },
  { value: 'new', label: 'What’s new' },
] as const

/**
 * The Explore Show Tracker catalog (FT-0329): categories that open and close, the member's progress overall and per category (as words),
 * and three views of the same guides. Opening a guide is what marks it explored (the guide page does that after it renders).
 */
export function ExploreCatalog({ categories, total, explored, nextKey, nextTitle }: {
  categories: CategoryRows[]
  total: number
  explored: number
  nextKey: string | null
  nextTitle: string | null
}) {
  const [view, setView] = useState<ExploreView>('all')
  const shown = categories
    .map((category) => ({ ...category, guides: category.guides.filter((guide) => view === 'all' || (view === 'new' ? guide.state === 'new' || guide.state === 'updated' : guide.state !== 'explored')) }))
    .filter((category) => category.guides.length > 0)
  return (
    <>
      <div className="explore-overall">
        <p>{explored} of {total} explored</p>
        <ProgressBar className="explore-bar" value={explored} max={total} size="sm" decorative />
      </div>
      <div className="explore-actions">
        {nextKey && <Button asChild><Link href={`/explore/${nextKey}`}>{explored === 0 ? 'Start exploring' : 'Continue exploring'}<span className="sr-only">: {nextTitle}</span></Link></Button>}
        <SegmentedControl label="Show" options={VIEWS} value={view} onValueChange={setView} />
      </div>
      {shown.length === 0 && <p className="explore-empty">{view === 'new' ? 'Nothing new or updated right now.' : 'You have explored everything.'}</p>}
      {shown.map((category) => (
        <Disclosure key={`${category.key}-${view}`} title={category.title} summary={`${category.explored} of ${categories.find((entry) => entry.key === category.key)?.guides.length ?? category.guides.length} explored`} defaultOpen={view !== 'all' || shown.length === 1}>
          <ul className="explore-guides">
            {category.guides.map((guide) => (
              <li key={guide.key}>
                <Link className="explore-guide-link" href={`/explore/${guide.key}`}>
                  <span className="explore-guide-title">{guide.title}</span>
                  <span className="explore-guide-summary">{guide.summary}</span>
                  {guide.state === 'explored'
                    ? <span className="explore-state"><Check aria-hidden="true" /><span className="sr-only">Explored</span></span>
                    : STATE_LABEL[guide.state] && <span className="explore-state">{STATE_LABEL[guide.state]}</span>}
                </Link>
              </li>
            ))}
          </ul>
        </Disclosure>
      ))}
    </>
  )
}

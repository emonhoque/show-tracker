'use client'

import { useState } from 'react'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { InfoPopover } from './ActivityInfo'
import { SectionHeader } from './SectionHeader'

type Period = 'year' | 'all'

export interface ActivityValues {
  pastShows: number
  uniqueArtists: number
  badgesUnlocked: number
  /** Set figures (V2.1 Task 6); absent for a caller that has none. */
  sets?: number
  b2bSets?: number
  specialtySets?: number
  repeatSets?: number
  festivalDays?: number
}

export function ActivityStats({ year, thisYear, allTime }: { year: number; thisYear: ActivityValues; allTime: ActivityValues }) {
  const [period, setPeriod] = useState<Period>('year')
  const values = period === 'year' ? thisYear : allTime
  const festivalDays = values.festivalDays ?? 0
  // Four equally prominent figures. Festival days are already inside the attendance total, so they are noted beneath it, never added.
  const items: { label: string; value: number; note?: string }[] = [
    { label: 'Shows attended', value: values.pastShows, note: festivalDays > 0 ? `Including ${festivalDays.toLocaleString('en-US')} festival ${festivalDays === 1 ? 'day' : 'days'}` : undefined },
    { label: 'Sets seen', value: values.sets ?? 0 },
    { label: 'Unique artists', value: values.uniqueArtists },
    { label: 'Badges earned', value: values.badgesUnlocked },
  ]

  return (
    <section aria-labelledby="home-activity-title" className="home-activity">
      <SectionHeader id="home-activity-title" title="Your activity">
        <SegmentedControl
          label="Activity period"
          value={period}
          onValueChange={setPeriod}
          options={[
            { value: 'year', label: 'This year' },
            { value: 'all', label: 'All time' },
          ]}
        />
      </SectionHeader>
      <dl className="home-stats" aria-live="polite">
        {items.map(({ label, value, note }) => (
          <div key={label} className="home-stat">
            <dt>{label}{note && <small className="home-stat-note">{note}</small>}</dt>
            <dd>{value.toLocaleString('en-US')}</dd>
          </div>
        ))}
      </dl>
      <p className="home-quiet home-stats-note">
        {period === 'year' && <span>Since January {year}</span>}
        <InfoPopover label="How these are counted">
          Shows attended are the ones you marked Went, and festival days count as shows. Badges count by the year they were achieved.
        </InfoPopover>
      </p>
    </section>
  )
}

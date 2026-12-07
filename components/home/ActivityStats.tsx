'use client'

import { useState } from 'react'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { SectionHeader } from './SectionHeader'

type Period = 'year' | 'all'

export interface ActivityValues {
  pastShows: number
  uniqueArtists: number
  badgesUnlocked: number
}

export function ActivityStats({ year, thisYear, allTime }: { year: number; thisYear: ActivityValues; allTime: ActivityValues }) {
  const [period, setPeriod] = useState<Period>('year')
  const values = period === 'year' ? thisYear : allTime
  const items = [
    { label: 'Past shows', value: values.pastShows },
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
        {items.map(({ label, value }) => (
          <div key={label} className="home-stat">
            <dt>{label}</dt>
            <dd>{value.toLocaleString('en-US')}</dd>
          </div>
        ))}
      </dl>
      <p className="home-quiet home-stats-note">
        {period === 'year' ? `Since January ${year}. ` : ''}Past shows are the ones you marked Went. Badges count by the year they were achieved.
      </p>
    </section>
  )
}

'use client'

import { useState, type ReactNode } from 'react'
import Link from '@/components/PressLink'
import { useFeatures } from '@/components/features/FeatureVisibility'
import { featureIcon } from '@/components/ProfileTabs'
import { ProfileShell } from '@/components/ProfileShell'
import { Button } from '@/components/ui/button'
import { StatePanel } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import type { AvailableFeature } from '@/lib/feature-access'
import { FEATURES, featureVisible, type FeatureId } from '@/lib/features'
import { featureInSentence, keptWhileHidden } from '@/lib/feature-words'

/** The pages of features that were on for everybody: what they are called, and what is said while they are off. A page of Studio is not found instead. */
const OFF_PAGES: Partial<Record<AvailableFeature, { label: string; /** "Badges are", not "is". */ many?: true; kept?: string; profile?: true }>> = {
  spending: { label: 'Spending', kept: 'Your expenses are kept and are here again once it is back on.', profile: true },
  merch: { label: 'Merch', kept: 'Your items and their photos are kept and are here again once it is back on.', profile: true },
  goals: { label: 'Goals', many: true, kept: 'Your goals are kept and count everything you do meanwhile.', profile: true },
  bucket_list: { label: 'Bucket list', kept: 'Your artists are kept. Alerts are paused until it is back on.', profile: true },
  recap: { label: 'Recap', kept: 'Nothing is lost: it is made from your shows each time you open it.', profile: true },
  passport: { label: 'Passport', kept: 'Your stamps are kept, and visits you make meanwhile get theirs too.', profile: true },
  badges: { label: 'Badges', many: true, kept: 'Your badges are kept. What you earn meanwhile is awarded once it is back on.', profile: true },
  concert_day: { label: 'Concert Day', kept: 'Your checklist and your plans are kept. The show’s own page has the times and your ticket.' },
  festival_mode: { label: 'Festival Mode', kept: 'Your plan is kept. Each day’s own page still has its lineup and your ticket.' },
}

/**
 * The page of an optional feature. While an administrator has it off, it says so, and nothing of it is drawn. For the ones a member may hide (FT-0384): while the member hides it, a link that still leads here (a saved address, an old notification)
 * says so and offers it back; opening the link turns nothing on.
 */
export function FeaturePage({ feature, children }: { feature: AvailableFeature; children: ReactNode }) {
  const { off } = useFeatures()
  if (off.includes(feature)) return <FeatureOff feature={feature} />
  const own = FEATURES.find(({ id }) => id === feature)
  return own ? <HiddenOrShown feature={own.id}>{children}</HiddenOrShown> : children
}

/** An administrator turned the feature off (Access Management). Nothing of it is gone, and nobody has to do anything. */
function FeatureOff({ feature }: { feature: AvailableFeature }) {
  const { label, many, kept, profile } = OFF_PAGES[feature] ?? { label: 'This page' }
  const panel = (
    <StatePanel icon={featureIcon(feature)} title={`${label} ${many ? 'are' : 'is'} turned off at the moment`} description={kept ?? 'Everything you saved is kept and is here again once it is back on.'}>
      <Button asChild variant="outline"><Link href={profile ? '/profile' : '/shows'}>{profile ? 'Go to Profile' : 'Go to Shows'}</Link></Button>
    </StatePanel>
  )
  if (profile) return <ProfileShell title={label}>{panel}</ProfileShell>
  return <main id="main-content" tabIndex={-1} className="show-page"><h1 className="sr-only">{label}</h1><div className="pt-4">{panel}</div></main>
}

function HiddenOrShown({ feature, children }: { feature: FeatureId; children: ReactNode }) {
  const { choices, setVisible } = useFeatures()
  const { showToast } = useToast()
  const [saving, setSaving] = useState(false)
  if (featureVisible(choices, feature)) return children

  const show = async () => {
    setSaving(true)
    const saved = await setVisible(feature, true)
    setSaving(false)
    if (!saved) showToast({ title: 'Your choice could not be saved', description: 'Check your connection and try again.', type: 'error' })
    // The button that was pressed is gone with this page.
    else document.getElementById('main-content')?.focus({ preventScroll: true })
  }
  const name = featureInSentence(feature)
  return (
    <ProfileShell title={FEATURES.find(({ id }) => id === feature)!.label}>
      <StatePanel icon={featureIcon(feature)} title={`You’ve hidden ${name}`} description={keptWhileHidden(feature)}>
        <Button onClick={() => void show()} loading={saving}>Show {name} again</Button>
        <Button asChild variant="outline"><Link href="/profile">Go to Profile</Link></Button>
      </StatePanel>
    </ProfileShell>
  )
}

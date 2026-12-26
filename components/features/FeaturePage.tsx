'use client'

import { useState, type ReactNode } from 'react'
import Link from '@/components/PressLink'
import { useFeatures } from '@/components/features/FeatureVisibility'
import { featureIcon } from '@/components/ProfileTabs'
import { ProfileShell } from '@/components/ProfileShell'
import { Button } from '@/components/ui/button'
import { StatePanel } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import { FEATURES, featureVisible, type FeatureId } from '@/lib/features'
import { featureInSentence, keptWhileHidden } from '@/lib/feature-words'

/**
 * The page of an optional feature (FT-0384). While the member hides it, a link that still leads here (a saved address, an old notification)
 * says so and offers it back; opening the link turns nothing on.
 */
export function FeaturePage({ feature, children }: { feature: FeatureId; children: ReactNode }) {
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

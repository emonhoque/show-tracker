'use client'

import { EyeOff } from 'lucide-react'
import { useFeatures } from '@/components/features/FeatureVisibility'
import { featureIcon } from '@/components/ProfileTabs'
import { featureVisible, hiddenFeatures } from '@/lib/features'

/** "All shown" or "2 hidden", for the directory and the Settings Board's tile. */
export function featuresNow({ choices, features }: Pick<ReturnType<typeof useFeatures>, 'choices' | 'features'>): string {
  const hidden = hiddenFeatures(choices, features).length
  return hidden ? `${hidden} hidden` : 'All shown'
}

/** The picture of the Features tile on the Settings Board (FT-0387): each optional feature, the hidden ones greyed with an eye struck out. */
export function FeatureIcons() {
  const { choices, features } = useFeatures()
  return (
    <ul className="feature-icons" aria-hidden="true">
      {features.map(({ id, label }) => {
        const shown = featureVisible(choices, id), Icon = shown ? featureIcon(id) : EyeOff
        return <li key={id} data-hidden={shown ? undefined : ''}><Icon />{label}</li>
      })}
    </ul>
  )
}

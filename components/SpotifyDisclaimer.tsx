'use client'

import { Unplug } from 'lucide-react'
import { StatePanel } from '@/components/ui/state-panel'

interface SpotifyDisclaimerProps {
  feature?: string
}

export function SpotifyDisclaimer({}: SpotifyDisclaimerProps) {
  return (
    <StatePanel
      icon={Unplug}
      title="Spotify is unavailable"
      description="Artist search and new releases need Spotify, which is not available right now. Try again later."
    />
  )
}

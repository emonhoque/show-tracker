'use client'

import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react'
import { choicesAsOffered, featureChoices, featureVisible, NO_PARTS, offeredFeatures, type FeatureChoices, type FeatureId, type StudioParts } from '@/lib/features'

interface FeatureVisibility {
  /** The optional features there are for this member now. A list of features draws these. */
  features: ReturnType<typeof offeredFeatures>
  choices: FeatureChoices
  /** What this member has in Studio beside the Journal. */
  parts: StudioParts
  /** Shown or hidden at once, then saved to the account. False when it could not be saved: the earlier choice is back. */
  setVisible: (id: FeatureId, visible: boolean) => Promise<boolean>
}

/** Outside the provider (the offline page, the UI Kit) nothing is hidden, and there is no Journal and no Studio. */
const NEITHER = { journal: false, studio: false }
const FeatureContext = createContext<FeatureVisibility>({ features: offeredFeatures(NEITHER), choices: choicesAsOffered({}, NEITHER), parts: NO_PARTS, setVisible: async () => false })

/**
 * Which optional features this member shows (lib/features.ts), as the layout read them with the account, so a page never draws a hidden
 * feature and then takes it away. The layout persists across client navigations: a choice made here applies at once everywhere, and one
 * made on another device with the next load.
 */
export function FeatureVisibilityProvider({ initial, journal, studio, parts = NO_PARTS, children }: {
  initial: FeatureChoices; /** Whether the Journal is on for this member, and Studio. */ journal: boolean; studio: boolean; parts?: StudioParts; children: ReactNode
}) {
  const [choices, setChoices] = useState(initial)
  // The layout is rendered again by sign-in, sign-out and a refresh; another answer from it replaces what is here.
  const text = JSON.stringify(initial)
  const [read, setRead] = useState(text)
  if (text !== read) { setRead(text); setChoices(initial) }

  // Only the newest change of a feature decides what is shown, however the answers arrive.
  const latest = useRef(new Map<FeatureId, number>())
  const setVisible = useCallback(async (id: FeatureId, visible: boolean) => {
    const turn = (latest.current.get(id) ?? 0) + 1
    latest.current.set(id, turn)
    const put = (value: boolean) => setChoices((current) => ({ ...current, [id]: value }))
    put(visible)
    try {
      const response = await fetch('/api/profile/features', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ feature: id, visible }),
      })
      const saved = response.ok ? featureChoices((await response.json() as { features?: unknown }).features)[id] : undefined
      if (saved !== visible) throw new Error('The choice was not saved')
      return true
    } catch (error) {
      console.error('Error saving a feature choice:', error)
      if (latest.current.get(id) === turn) put(!visible)
      return false
    }
  }, [])

  const { stubs, festivals } = parts
  const value = useMemo(() => ({ features: offeredFeatures({ journal, studio }), choices: choicesAsOffered(choices, { journal, studio }), parts: { stubs, festivals }, setVisible }), [choices, journal, studio, stubs, festivals, setVisible])
  return <FeatureContext.Provider value={value}>{children}</FeatureContext.Provider>
}

export const useFeatures = () => useContext(FeatureContext)
/** Whether the member shows this feature. */
export const useFeature = (id: FeatureId) => featureVisible(useContext(FeatureContext).choices, id)
/** What the member has in Studio: nothing while they hide it. */
export function useStudioParts(): StudioParts {
  const { choices, parts } = useContext(FeatureContext)
  return featureVisible(choices, 'studio') ? parts : NO_PARTS
}

'use client'

import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react'
import { turnedOff, UNKNOWN_STATES, type AvailableFeature } from '@/lib/feature-access'
import { choicesAsOffered, featureChoices, featureVisible, NO_PARTS, offeredFeatures, type FeatureChoices, type FeatureId, type StudioParts } from '@/lib/features'

interface FeatureVisibility {
  /** The optional features there are for this member now. A list of features draws these. */
  features: ReturnType<typeof offeredFeatures>
  choices: FeatureChoices
  /** What an administrator has turned off for this member, or never given them. */
  off: readonly AvailableFeature[]
  /** Shown or hidden at once, then saved to the account. False when it could not be saved: the earlier choice is back. */
  setVisible: (id: FeatureId, visible: boolean) => Promise<boolean>
}

/** Outside the provider (the offline page, the UI Kit) nothing is hidden, and only what members always had is there. */
const USUAL = turnedOff(UNKNOWN_STATES)
const FeatureContext = createContext<FeatureVisibility>({ features: offeredFeatures(USUAL), choices: choicesAsOffered({}, USUAL), off: USUAL, setVisible: async () => false })

/**
 * Which optional features this member shows (lib/features.ts), as the layout read them with the account, so a page never draws a hidden
 * feature and then takes it away. The layout persists across client navigations: a choice made here applies at once everywhere, and one
 * made on another device with the next load. What an administrator turns off or on reaches an open page by FeatureSync; its requests are refused at once.
 */
export function FeatureVisibilityProvider({ initial, off = USUAL, children }: { initial: FeatureChoices; off?: readonly AvailableFeature[]; children: ReactNode }) {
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

  // The layout makes a new list each time it is rendered; the same features off are the same value.
  const offText = off.join()
  const value = useMemo(() => {
    const gone = offText.split(',') as AvailableFeature[]
    return { features: offeredFeatures(gone), choices: choicesAsOffered(choices, gone), off: gone, setVisible }
  }, [choices, offText, setVisible])
  return <FeatureContext.Provider value={value}>{children}</FeatureContext.Provider>
}

export const useFeatures = () => useContext(FeatureContext)
/** Whether the member shows this feature. False as well while it is off for them. */
export const useFeature = (id: FeatureId) => featureVisible(useContext(FeatureContext).choices, id)
/** Whether a feature is on for this member (Access Management). For the ones a member may hide, useFeature() says both. */
export const useAvailable = (feature: AvailableFeature) => !useContext(FeatureContext).off.includes(feature)
/** What the member has in Studio: nothing while they hide it. */
export function useStudioParts(): StudioParts {
  const { choices, off } = useContext(FeatureContext)
  return featureVisible(choices, 'studio') ? { stubs: !off.includes('ticket_stubs'), festivals: !off.includes('dream_festivals') } : NO_PARTS
}

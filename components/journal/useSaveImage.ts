import { useState } from 'react'
import { useToast } from '@/components/ui/toast'
import type { HandedOver, shareMade } from '@/lib/artwork/share'

const READY_MS = 20_000

/** "Save image" of a card, a stub and a poster: the share sheet on a phone, a download elsewhere, and what is said about it. */
export function useSaveImage() {
  const { showToast } = useToast(), [making, setMaking] = useState(false)
  const said = (outcome: HandedOver) => { if (outcome === 'downloaded') showToast({ title: 'Image saved', type: 'success' }) }
  async function save(make: () => ReturnType<typeof shareMade>) {
    setMaking(true)
    try {
      const outcome = await make()
      if (typeof outcome === 'string') said(outcome)
      else showToast({ title: 'The image is ready', type: 'success', duration: READY_MS, action: { label: 'Share', onPress: () => void outcome().then(said) } })
    } catch { showToast({ title: 'The image could not be made. Try again.', type: 'error' }) }
    setMaking(false)
  }
  return { making, save }
}

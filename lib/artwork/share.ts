// Handing a finished picture to the member: the show artwork, the Recap artwork and the journal cards use the same two ways.

import { downloadFile } from '@/lib/download'

export const isPhone = () => /iPhone|iPad|iPod|Android/i.test(navigator.userAgent)

let takesFiles: { by: Navigator['canShare']; answer: boolean } | null = null

/**
 * Whether this device's share sheet takes an image file: phones only, so a desktop keeps its Download. On such a phone
 * the share sheet already offers Save Image, so Share is the one action and a separate Download is not offered
 * (FC-048, QA-010). Probed with a tiny PNG file.
 */
export function canShareImageFile(): boolean {
  try {
    if (!isPhone() || typeof navigator.share !== 'function' || !navigator.canShare) return false
    // Asked once: every card of a list has the button, and the answer belongs to the browser.
    if (takesFiles?.by !== navigator.canShare) {
      const probe = new File([new Uint8Array(1)], 'probe.png', { type: 'image/png' })
      takesFiles = { by: navigator.canShare, answer: navigator.canShare({ files: [probe] }) === true }
    }
    return takesFiles.answer
  } catch {
    return false
  }
}

/** Phones get the share sheet when it accepts files; everyone else, and a failed share, gets a download. */
export async function shareOrDownload(blob: Blob, name: string): Promise<'shared' | 'cancelled' | 'downloaded'> {
  const file = new File([blob], name, { type: blob.type || 'image/png' })
  if (isPhone() && navigator.share && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] })
      return 'shared'
    } catch (error) {
      if ((error as Error).name === 'AbortError') return 'cancelled'
    }
  }
  downloadFile(blob, name)
  return 'downloaded'
}

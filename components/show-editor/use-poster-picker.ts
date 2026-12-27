'use client'

import { useState } from 'react'
import { checkPickedImage } from '@/lib/image-upload-client'

export interface PosterPicker {
  file: File | null
  previewUrl: string | null
  /** Takes a chosen or dropped image: type and original-size limit only; resizing happens when the form is saved. */
  take: (file: File) => void
  /** Drops the chosen file and the preview; the caller clears the stored poster value. */
  remove: () => void
  /** Starts over from another saved poster (or none), without a chosen file. */
  reset: (previewUrl: string | null) => void
}

/**
 * The poster half of the form: the chosen file, its preview and the drop handling. `onMessage` receives the problem
 * with a refused image, or an empty string when an image was taken.
 */
export function usePosterPicker(initialPreview: string | null, onMessage: (message: string) => void): PosterPicker {
  const [file, setFile] = useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(initialPreview)
  const release = () => { if (previewUrl?.startsWith('blob:')) URL.revokeObjectURL(previewUrl) }
  return {
    file,
    previewUrl,
    take: (next) => {
      const problem = checkPickedImage(next)
      if (problem) {
        onMessage(problem)
        return
      }
      release()
      setFile(next)
      onMessage('')
      setPreviewUrl(URL.createObjectURL(next))
    },
    remove: () => {
      setFile(null)
      release()
      // Saving now stores no poster, so the preview must not fall back to the saved one.
      setPreviewUrl(null)
    },
    reset: (next) => {
      setFile(null)
      setPreviewUrl(next)
    },
  }
}

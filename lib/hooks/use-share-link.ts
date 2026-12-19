'use client'

import { useCallback } from 'react'
import { useCopy } from '@/lib/hooks/use-copy'

/**
 * Shares a page (FT-0334): the device's own share sheet where there is one, otherwise the link goes on the clipboard and the usual
 * "Link copied" confirmation says so. Dismissing the share sheet is a choice, not an error, and says nothing.
 */
export function useShareLink() {
  const copy = useCopy()
  return useCallback(async ({ title, text, path }: { title: string; text?: string; path: string }) => {
    const url = new URL(path, window.location.origin).toString()
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title, text, url })
        return
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return
        // Any other refusal falls through to the clipboard.
      }
    }
    await copy(url, 'Link')
  }, [copy])
}

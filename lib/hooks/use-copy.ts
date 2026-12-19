'use client'

import { useCallback } from 'react'
import { useToast } from '@/components/ui/toast'
import { copyText } from '@/lib/clipboard'

/**
 * The one answer to "did the copy work" (FT-0334). Every copy action in the application puts text on the clipboard through
 * this hook, so a success always reads "<What> copied" and a failure always says the same thing and what to do next.
 * `what` is the capitalised noun the member copied ("Address", "Presale code", "Link").
 */
export function useCopy() {
  const { showToast } = useToast()
  return useCallback(async (text: string, what: string, success?: { description?: string }) => {
    const copied = await copyText(text)
    showToast(copied
      ? { title: `${what} copied`, description: success?.description, type: 'success', duration: 2500 }
      : { title: 'Couldn’t copy', description: 'Your browser didn’t allow copying. Select the text and copy it yourself.', type: 'error', duration: 4000 })
    return copied
  }, [showToast])
}

'use client'

import { useState } from 'react'

/** Closing the checklist for good, saved on the account: shared by the line at Home's foot (FT-0018) and Getting started (FT-0380). */
export function useCloseChecklist() {
  const [closed, setClosed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const close = async () => {
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/profile/account-checklist', { method: 'POST' })
      if (!response.ok) throw new Error()
      // The card disappears under the pointer or focus: hand focus back to the page, not the document body.
      const main = document.getElementById('main-content')
      setClosed(true)
      main?.focus({ preventScroll: true })
    } catch {
      setError('This could not be closed. Try again.')
    } finally {
      setBusy(false)
    }
  }
  return { closed, busy, error, close }
}

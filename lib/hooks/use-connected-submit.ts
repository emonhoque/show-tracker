'use client'

import { useState, type FormEvent } from 'react'

export const NOT_CONNECTED = 'You’re offline. Connect to the internet and try again.'

/**
 * For a form whose action runs on the server: sent without a connection, the action would end on the error page and take what was typed
 * with it. `onSubmit` stops that one case and says so; everything else goes to the action as before.
 */
export function useConnectedSubmit() {
  const [notConnected, setNotConnected] = useState('')
  const onSubmit = (event: FormEvent) => {
    if (!navigator.onLine) event.preventDefault()
    setNotConnected(navigator.onLine ? '' : NOT_CONNECTED)
  }
  return { notConnected, onSubmit }
}

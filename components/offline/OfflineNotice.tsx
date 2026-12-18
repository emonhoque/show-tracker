'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Alert } from '@/components/ui/alert'
import { useBrowserOnline } from '@/lib/offline/connectivity'
import { READ_ONLY_MESSAGE } from '@/lib/offline/mode'
import './offline.css'

/*
 * One quiet line on the online pages when the browser loses its network (FT-0275): changes cannot be saved until it is back,
 * and the saved shows are one tap away (the page request falls back to the offline page). When the network returns it says
 * so for a few seconds while the copy refreshes (components/offline/OfflineSync.tsx), then disappears. No toast, no repeat.
 */

const BACK_ONLINE_MS = 4_000

export function OfflineNotice() {
  const online = useBrowserOnline()
  const [backOnline, setBackOnline] = useState(false)
  const wasOffline = useRef(false)

  useEffect(() => {
    if (!online) { wasOffline.current = true; return }
    if (!wasOffline.current) return
    wasOffline.current = false
    const show = setTimeout(() => setBackOnline(true), 0)
    const hide = setTimeout(() => setBackOnline(false), BACK_ONLINE_MS)
    return () => { clearTimeout(show); clearTimeout(hide) }
  }, [online])

  if (online && !backOnline) return null
  return (
    <div className="offline-notice">
      {online ? (
        <Alert tone="success">You’re back online. Updating your shows.</Alert>
      ) : (
        <Alert tone="info">
          You’re offline. {READ_ONLY_MESSAGE} <Link href="/shows" prefetch={false} className="font-semibold underline underline-offset-4">Saved shows</Link>
        </Alert>
      )}
    </div>
  )
}

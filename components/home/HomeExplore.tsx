'use client'

import { useState } from 'react'
import Link from '@/components/PressLink'
import { X } from 'lucide-react'
import { IconButton } from '@/components/ui/button'
import type { HomeExplore as HomeExploreData } from '@/lib/explore/read.server'
import '@/components/explore/explore.css'

/**
 * A single quiet line on Home (WS-K): where the member stands in Explore Show Tracker and a link to continue. One control closes it
 * for good (saved on the account); it never returns once closed, and it is gone when everything is explored.
 */
export function HomeExplore({ explore }: { explore: HomeExploreData }) {
  const [closed, setClosed] = useState(false)
  const [error, setError] = useState('')
  if (closed) return null
  const close = async () => {
    setError('')
    try {
      const response = await fetch('/api/explore/dismiss', { method: 'POST' })
      if (!response.ok) throw new Error()
      const main = document.getElementById('main-content')
      setClosed(true)
      main?.focus({ preventScroll: true })
    } catch { setError('This could not be closed. Try again.') }
  }
  return (
    <section className="home-explore" aria-label="Explore Show Tracker">
      <p>
        <Link href={`/explore/${explore.nextKey}`}>Explore Show Tracker</Link>
        <span className="text-muted-foreground"> · {explore.explored} of {explore.total} explored</span>
        {error && <span role="alert" className="text-danger"> · {error}</span>}
      </p>
      <IconButton label="Close Explore on Home" size="icon" variant="ghost" onClick={() => void close()}><X aria-hidden="true" /></IconButton>
    </section>
  )
}

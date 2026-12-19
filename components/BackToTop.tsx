'use client'

import { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import { ArrowUp } from 'lucide-react'
import { IconButton } from '@/components/ui/button'
import { shouldShowBackToTop } from '@/lib/back-to-top'

/**
 * Back to top (FT-0327): one floating control for the whole application shell, on desktop, in the browser on a phone and in the
 * installed app. Absent at the top of a page and on a page too short to scroll; it appears after a meaningful scroll down and goes
 * again on the way back. It sits clear of the mobile bottom bar and the device's safe areas (`--app-nav-bottom` already includes the
 * bottom inset), and moves keyboard focus to the page content so the button disappearing never strands it.
 */
export function BackToTop() {
  const pathname = usePathname()
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    let frame = 0
    const measure = () => {
      frame = 0
      const root = document.documentElement
      setVisible(shouldShowBackToTop({ scrollY: window.scrollY, viewportHeight: window.innerHeight, pageHeight: root.scrollHeight }))
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(measure) }
    schedule()
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    // A page that grows or shrinks after it loads (a list that fills in) changes whether it can scroll at all.
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null
    observer?.observe(document.body)
    return () => {
      if (frame) cancelAnimationFrame(frame)
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
      observer?.disconnect()
    }
    // A new page starts at the top: measure again.
  }, [pathname])

  if (!visible) return null

  const goToTop = () => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' })
    document.getElementById('main-content')?.focus({ preventScroll: true })
  }

  return (
    <div
      data-slot="back-to-top"
      className="pointer-events-none fixed z-40 bottom-[calc(1rem+var(--app-nav-bottom,0px))] right-[max(1rem,env(safe-area-inset-right,0px))] animate-in fade-in-0 slide-in-from-bottom-2 motion-reduce:animate-none"
    >
      <IconButton type="button" variant="outline" label="Back to top" onClick={goToTop}
        className="pointer-events-auto rounded-full bg-card shadow-lg">
        <ArrowUp />
      </IconButton>
    </div>
  )
}

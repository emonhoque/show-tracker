'use client'

import { useIsClient } from '@/lib/hooks/browser-state'

/** The part of the day in the viewer's own clock. */
export function partOfDay(hour: number): string {
  if (hour < 5) return 'Good evening'
  if (hour < 12) return 'Good morning'
  if (hour < 18) return 'Good afternoon'
  return 'Good evening'
}

/**
 * V2.1.6: "Good evening" over the member's first name. The server cannot know the viewer's clock, so it renders the
 * neutral "Welcome back" and the browser replaces the line after hydration; both are one line tall, so nothing moves.
 */
export function HomeGreeting({ name }: { name: string | null }) {
  const client = useIsClient()
  const lead = client ? partOfDay(new Date().getHours()) : 'Welcome back'
  return (
    <h1 className="home-greeting">
      <span className="home-greeting-lead">{lead}</span>
      {name && <><span className="sr-only">, </span><span className="home-greeting-name">{name}</span></>}
    </h1>
  )
}

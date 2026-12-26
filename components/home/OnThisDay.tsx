'use client'

import { useState, useSyncExternalStore } from 'react'
import { X } from 'lucide-react'
import Link from '@/components/PressLink'
import { ActionButton, IconButton } from '@/components/ui/button'
import { selectAttendeeNames } from '@/lib/attendee-names'
import { ON_THIS_DAY_KEY } from '@/lib/device-choices'
import { useIsClient } from '@/lib/hooks/browser-state'
import { yearsAgo, type Memory } from '@/lib/on-this-day'
import { HomeArtwork } from './HomeArtwork'
import { SectionHeader } from './SectionHeader'

/** Shown before "Show 2 more". */
const FIRST = 2
const NAMES = 3

// The day it was hidden on, on this device only. Read as the browser's own state, so a hidden card is never seen (lib/device-choices.ts).
const listeners = new Set<() => void>()
let hiddenHere: string | null = null // where storage is blocked: for this visit
const hiddenDay = () => { try { return hiddenHere ?? localStorage.getItem(ON_THIS_DAY_KEY) } catch { return hiddenHere } }
const onHidden = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }

/** "With Omar, Priya and 2 others", or nothing. */
function company(people: readonly string[]): string | null {
  if (people.length === 0) return null
  // One more name is no longer than "and 1 other".
  const { names, more } = selectAttendeeNames(people, people.length, people.length === NAMES + 1 ? NAMES + 1 : NAMES)
  if (more > 0) return `With ${names.join(', ')} and ${more} others`
  return `With ${names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`}`
}

/**
 * FT-0392: the shows the member went to on this date in earlier years, one quiet line each under the next show. Only on a day that has
 * one, never as a notification, and hidden for the rest of the day on request.
 */
export function OnThisDay({ memories, day }: { memories: readonly Memory[]; /** Today, yyyy-MM-dd in the shows' time zone. */ day: string }) {
  const mounted = useIsClient()
  const hidden = useSyncExternalStore(onHidden, () => hiddenDay() === day, () => false)
  const [all, setAll] = useState(false)
  if (hidden || memories.length === 0) return null

  const hide = () => {
    try { localStorage.setItem(ON_THIS_DAY_KEY, day) } catch { hiddenHere = day }
    for (const listener of listeners) listener()
    // The button is gone with the card: hand focus back to the page.
    document.getElementById('main-content')?.focus({ preventScroll: true })
  }
  const rest = memories.length - FIRST
  return (
    <section className="home-memories" aria-labelledby="home-memories-title" data-undecided={mounted ? undefined : 'memories'}>
      <SectionHeader id="home-memories-title" title="On this day">
        <IconButton label="Hide On this day for today" onClick={hide}><X /></IconButton>
      </SectionHeader>
      <ul>
        {(all ? memories : memories.slice(0, FIRST)).map((memory) => {
          const people = company(memory.people)
          return (
            <li key={memory.id}>
              <Link href={memory.href} className="home-memory" prefetch={false}>
                <span className="home-memory-poster"><HomeArtwork src={memory.artworkUrl} size="row" art={{ id: memory.id, title: memory.title, venue: memory.venue, city: memory.city }} /></span>
                <span className="home-memory-text">
                  <span className="home-memory-title">{memory.title}</span>
                  <span>{yearsAgo(memory.years)}{memory.venue && ` at ${memory.venue}`}</span>
                  {people && <span>{people}</span>}
                </span>
              </Link>
            </li>
          )
        })}
      </ul>
      {rest > 0 && !all && <ActionButton onClick={() => setAll(true)}>Show {rest} more</ActionButton>}
    </section>
  )
}

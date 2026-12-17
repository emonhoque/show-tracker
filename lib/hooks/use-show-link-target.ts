'use client'

// Legacy links (`/shows#show-<uuid>`, DEC-130): select the right tab, scroll to the card and highlight it. A target
// that is in none of the loaded lists (a past show on a page not loaded yet, or one that was deleted) opens its
// canonical show page instead of failing silently.

import { useEffect, useRef, type Dispatch, type SetStateAction } from 'react'
import { useRouter } from 'next/navigation'
import { showPath } from '@/lib/show-share'
import type { ShowListTab } from '@/lib/show-list-filters'
import type { Show } from '@/lib/types'

const uuidPattern = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i

interface UseShowLinkTargetOptions {
  /** Both lists are in (or failed): not before. */
  ready: boolean
  upcomingShows: Show[]
  pastShows: Show[]
  pastSeriesExtras: Show[]
  pastSeriesTruncated: boolean
  grouped: boolean
  setActiveTab: (tab: ShowListTab) => void
  setExpandedSeries: Dispatch<SetStateAction<Set<string>>>
}

export function useShowLinkTarget({
  ready, upcomingShows, pastShows, pastSeriesExtras, pastSeriesTruncated, grouped, setActiveTab, setExpandedSeries,
}: UseShowLinkTargetOptions) {
  const router = useRouter()
  const handledHash = useRef<string | null>(null)
  useEffect(() => {
    if (!ready) return
    function followShowLink(event?: Event) {
      const hash = window.location.hash
      if (!hash.startsWith('#show-')) return
      // Follow each link once: a later refresh of the lists (an RSVP, say) must not re-expand a group the member collapsed.
      if (!event && handledHash.current === hash) return
      handledHash.current = hash
      const id = hash.slice(6)
      // Past dates that arrived only to complete a series card exist on the page only inside that card.
      const inPast = pastShows.find(show => show.id === id)
        ?? (grouped && !pastSeriesTruncated ? pastSeriesExtras.find(show => show.id === id) : undefined)
      const inUpcoming = upcomingShows.find(show => show.id === id)
      const target = inPast ?? inUpcoming
      if (inPast) setActiveTab('past')
      else if (inUpcoming) setActiveTab('upcoming')
      // A show inside a collapsed series card: expand its group first so the card exists to scroll to.
      if (target?.series_id) setExpandedSeries(prev => new Set(prev).add(`${inPast ? 'past' : 'upcoming'}:${target.series_id}`))
      if (target) {
        requestAnimationFrame(() => requestAnimationFrame(() => {
          document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'center' })
        }))
        return
      }
      if (uuidPattern.test(id)) {
        router.replace(showPath(id))
        return
      }
      requestAnimationFrame(() => {
        document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'center' })
      })
    }
    const pending = requestAnimationFrame(() => followShowLink())
    window.addEventListener('hashchange', followShowLink)
    return () => {
      cancelAnimationFrame(pending)
      window.removeEventListener('hashchange', followShowLink)
    }
  }, [ready, upcomingShows, pastShows, pastSeriesExtras, pastSeriesTruncated, grouped, router, setActiveTab, setExpandedSeries])
}

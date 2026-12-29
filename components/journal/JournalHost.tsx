'use client'

import { createContext, useContext, useEffect, useMemo, type ComponentProps, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { useFeature } from '@/components/features/FeatureVisibility'
import Link from '@/components/PressLink'
import { serverJournal, type JournalApi } from '@/lib/journal/client'
import { forgetShelf, touchesJournal } from '@/lib/journal/shelf'
import { useReturnOrigin } from '@/lib/navigation-history'
import { onChange } from '@/lib/page-answers'

/** The places of the Journal, and the show a card belongs to. */
export type Place = { at: 'journal' } | { at: 'new'; showId?: string } | { at: 'card'; id: string } | { at: 'edit'; id: string } | { at: 'show'; showId: string }

export const placeHref = (place: Place): string => {
  switch (place.at) {
    case 'journal': return '/profile/journal'
    case 'new': return `/profile/journal/new${place.showId ? `?show=${encodeURIComponent(place.showId)}` : ''}`
    case 'card': return `/profile/journal/${place.id}`
    case 'edit': return `/profile/journal/${place.id}/edit`
    case 'show': return `/shows/${encodeURIComponent(place.showId)}`
  }
}

export interface JournalHost {
  member: string
  api: JournalApi
  /** `instead`: the present page leaves the history; where the browser came from there, it goes back. */
  go: (place: Place, instead?: boolean) => void
}
const HostContext = createContext<JournalHost | null>(null)
export function useJournalHost(): JournalHost {
  const host = useContext(HostContext)
  if (!host) throw new Error('The Journal needs its host.')
  return host
}
export const JournalHostProvider = HostContext.Provider

/** What is kept of the Journal in memory goes when the member answers a show or changes one, from the first use of it on. */
let following = false
export function useFollowsChanges() {
  useEffect(() => {
    if (following) return
    following = true
    onChange((pathname) => { if (touchesJournal(pathname)) forgetShelf() })
  }, [])
}

/**
 * Where the cards are listed: in Studio while the member has it, else on the Journal's own page. That address opens either, so a member who came from
 * it goes back to it.
 */
export function useJournalHome(): { href: string; label: string } {
  const studio = useFeature('studio'), origin = useReturnOrigin()?.split(/[?#]/)[0]
  return { href: studio && origin !== placeHref({ at: 'journal' }) ? '/profile/studio?show=journal' : placeHref({ at: 'journal' }), label: studio ? 'Studio' : 'Journal' }
}

/** The Journal of the signed-in member, on its own pages. */
export function OwnJournal({ member, children }: { member: string; children: ReactNode }) {
  const router = useRouter(), origin = useReturnOrigin(), { href: home } = useJournalHome()
  useFollowsChanges()
  const host = useMemo<JournalHost>(() => ({
    member, api: serverJournal,
    go(place, instead) {
      const href = place.at === 'journal' ? home : placeHref(place)
      if (instead && origin?.split(/[?#]/)[0] === href.split('?')[0]) router.back()
      else if (instead) router.replace(href)
      else router.push(href)
    },
  }), [member, origin, router, home])
  return <HostContext value={host}>{children}</HostContext>
}

export const JournalLink = ({ to, ...props }: Omit<ComponentProps<typeof Link>, 'href'> & { to: Place }) => <Link {...props} href={placeHref(to)} />

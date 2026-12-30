'use client'

import { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ComponentProps, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { useFeature, useStudioParts } from '@/components/features/FeatureVisibility'
import Link from '@/components/PressLink'
import { useReturnOrigin } from '@/lib/navigation-history'
import { useFirstAnswer } from '@/lib/page-answers'
import { problemOf, type Studio, type StudioProblem } from '@/lib/studio/client'
import { ownStudio } from '@/lib/studio/own'
import { SAVED, type StudioStore } from '@/lib/studio/store'

/** What the front page shows: everything, or one kind. */
export const SHOWN = ['all', 'journal', 'stubs', 'festivals'] as const
export type Shown = (typeof SHOWN)[number]
/** The places of Studio. The cards of the Journal keep their own addresses (JournalHost). */
export type Place = { at: 'studio'; shown?: Shown } | { at: 'ticket'; showId: string } | { at: 'stub'; id: string } | { at: 'festival'; id?: string } | { at: 'show'; showId: string }

export const placeHref = (place: Place): string => {
  switch (place.at) {
    case 'studio': return `/profile/studio${!place.shown || place.shown === 'all' ? '' : `?show=${place.shown}`}`
    case 'ticket': return `/profile/studio/stubs/new?show=${encodeURIComponent(place.showId)}`
    case 'stub': return `/profile/studio/stubs/${place.id}`
    case 'festival': return `/profile/studio/festivals/${place.id ?? 'new'}`
    case 'show': return `/shows/${encodeURIComponent(place.showId)}`
  }
}

export interface StudioHost {
  store: StudioStore
  /** Whether this member has a Journal beside it: without one its cards, and every way to make one, are left out. */
  journal: boolean
  /** Whether this member may tear stubs, and make up festivals; what is off is left out in the same way. */
  stubs: boolean
  festivals: boolean
  /** `instead`: the present page leaves the history. */
  go: (place: Place, instead?: boolean) => void
  /** The page that is open has a lasting address now: a new festival was saved for the first time. */
  named: (place: Place) => void
}
const HostContext = createContext<StudioHost | null>(null)
export function useStudioHost(): StudioHost {
  const host = useContext(HostContext)
  if (!host) throw new Error('Studio needs its host.')
  return host
}

/** Nothing that is still to be saved is left behind when the tab is closed, also after the pages of Studio were left. Once for each store. */
const watched = new WeakSet<StudioStore>()
function watch(store: StudioStore) {
  if (watched.has(store)) return
  watched.add(store)
  window.addEventListener('online', () => store.flush())
  window.addEventListener('pagehide', () => store.end())
  window.addEventListener('beforeunload', (event) => { if (store.unsaved()) { store.flush(); event.preventDefault() } })
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') store.flush() })
}
export function StudioHostProvider({ value, children }: { value: StudioHost; children: ReactNode }) {
  const { store } = value
  useEffect(() => { watch(store); return () => store.flush() }, [store])
  return <HostContext value={value}>{children}</HostContext>
}

/** Studio of the signed-in member, on its own pages and around the front page of the Journal. */
export function OwnStudio({ member, children }: { member: string; children: ReactNode }) {
  const router = useRouter(), origin = useReturnOrigin(), journal = useFeature('journal'), { stubs, festivals } = useStudioParts()
  const host = useMemo<StudioHost>(() => ({
    store: ownStudio(member), journal, stubs, festivals,
    go(place, instead) {
      const href = placeHref(place)
      if (instead && origin?.split(/[?#]/)[0] === href.split('?')[0]) router.back()
      else if (instead) router.replace(href)
      else router.push(href)
    },
    named: (place) => window.history.replaceState(null, '', placeHref(place)),
  }), [member, journal, stubs, festivals, origin, router])
  return <StudioHostProvider value={host}>{children}</StudioHostProvider>
}

export const StudioLink = ({ to, ...props }: Omit<ComponentProps<typeof Link>, 'href'> & { to: Place }) => <Link {...props} href={placeHref(to)} />

/** What this member can make here, in words: "a card, a ticket stub or a festival". */
export function useMakeable() {
  const { journal, stubs, festivals } = useStudioHost()
  return (card: string, stub: string, festival: string) => { const all = [...(journal ? [card] : []), ...(stubs ? [stub] : []), ...(festivals ? [festival] : [])]; return all.length > 1 ? `${all.slice(0, -1).join(', ')} or ${all.at(-1)}` : all[0] ?? '' }
}

const nothing = () => null
/** What the member has made, asked for on the first visit. */
export function useShelf() {
  const { store } = useStudioHost(), shelf = useSyncExternalStore(store.subscribe, store.read, nothing)
  const [problem, setProblem] = useState<StudioProblem | null>(null), [asked, setAsked] = useState(0)
  const first = useFirstAnswer<Studio>('/api/studio'), given = first?.current ? first.data : null
  useEffect(() => {
    let left = false
    if (given) store.stock(given)
    store.load(asked > 0).catch((error) => { if (!left) setProblem(problemOf(error)) })
    return () => { left = true }
  }, [store, asked, given])
  return { shelf, savingOf: (id: string) => shelf?.saving.get(id) ?? SAVED, problem: shelf ? null : problem, again: () => { setProblem(null); setAsked((n) => n + 1) } }
}

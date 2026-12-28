'use client'

import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ComponentProps } from 'react'
import Link from '@/components/PressLink'
import { problemOf, type StudioApi, type StudioProblem } from '@/lib/studio/client'
import { SAVED, type StudioStore } from '@/lib/studio/store'

/** What the front page shows: everything, or one kind. */
export type Shown = 'all' | 'journal' | 'stubs' | 'festivals'
/** The places of Studio. Those of the Journal keep their own addresses (JournalHost). */
export type Place = { at: 'studio'; shown?: Shown } | { at: 'ticket'; showId: string } | { at: 'stub'; id: string } | { at: 'festival'; id?: string } | { at: 'show'; showId: string }

export const placeHref = (place: Place): string => {
  switch (place.at) {
    case 'studio': return !place.shown || place.shown === 'all' ? '/profile/studio' : place.shown === 'journal' ? '/profile/journal' : `/profile/studio/${place.shown}`
    case 'ticket': return `/profile/studio/stubs/new?show=${encodeURIComponent(place.showId)}`
    case 'stub': return `/profile/studio/stubs/${place.id}`
    case 'festival': return `/profile/studio/festivals/${place.id ?? 'new'}`
    case 'show': return `/shows/${encodeURIComponent(place.showId)}`
  }
}

export interface StudioHost {
  api: StudioApi
  store: StudioStore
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

/** The host of the Studio pages. Nothing that is still to be saved is left behind when they are closed. */
export function StudioHostProvider({ value, children }: ComponentProps<typeof HostContext.Provider> & { value: StudioHost }) {
  const { store } = value
  useEffect(() => {
    const flush = () => store.flush(), end = () => store.end(), hidden = () => { if (document.visibilityState === 'hidden') store.flush() }
    const warn = (event: BeforeUnloadEvent) => { if (store.unsaved()) { store.flush(); event.preventDefault() } }
    window.addEventListener('online', flush)
    window.addEventListener('pagehide', end)
    window.addEventListener('beforeunload', warn)
    document.addEventListener('visibilitychange', hidden)
    return () => {
      window.removeEventListener('online', flush)
      window.removeEventListener('pagehide', end)
      window.removeEventListener('beforeunload', warn)
      document.removeEventListener('visibilitychange', hidden)
      flush()
    }
  }, [store])
  return <HostContext value={value}>{children}</HostContext>
}

export const StudioLink = ({ to, ...props }: Omit<ComponentProps<typeof Link>, 'href'> & { to: Place }) => <Link {...props} href={placeHref(to)} />

const nothing = () => null
/** What the member has made, asked for on the first visit. */
export function useShelf() {
  const { store } = useStudioHost(), shelf = useSyncExternalStore(store.subscribe, store.read, nothing)
  const [problem, setProblem] = useState<StudioProblem | null>(null), [asked, setAsked] = useState(0)
  useEffect(() => {
    let left = false
    store.load(asked > 0).catch((error) => { if (!left) setProblem(problemOf(error)) })
    return () => { left = true }
  }, [store, asked])
  return { shelf, savingOf: (id: string) => shelf?.saving.get(id) ?? SAVED, problem: shelf ? null : problem, again: () => { setProblem(null); setAsked((n) => n + 1) } }
}

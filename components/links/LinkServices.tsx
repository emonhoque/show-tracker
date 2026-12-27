'use client'

import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react'
import { linkServices, type LinkKind, type LinkServices } from '@/lib/link-services'

interface LinkServicesState {
  services: LinkServices
  /** Used at once, then saved to the account. False when it could not be saved: the earlier choice is back. */
  choose: <K extends LinkKind>(kind: K, service: LinkServices[K]) => Promise<boolean>
}

/** Outside the provider (the offline page, the UI Kit) the starting order holds. */
const LinkServicesContext = createContext<LinkServicesState>({ services: linkServices(null), choose: async () => false })

/** Which music service and maps app come first for this member (lib/link-services.ts), as the layout read them with the account. */
export function LinkServicesProvider({ initial, children }: { initial: LinkServices; children: ReactNode }) {
  const [services, setServices] = useState(initial)
  // The layout is rendered again by sign-in, sign-out and a refresh; another answer from it replaces what is here.
  const text = JSON.stringify(initial)
  const [read, setRead] = useState(text)
  if (text !== read) { setRead(text); setServices(initial) }

  // Only the newest change of a kind decides, however the answers arrive.
  const latest = useRef({ music: 0, maps: 0 })
  const choose = useCallback<LinkServicesState['choose']>(async (kind, service) => {
    const turn = ++latest.current[kind]
    const before = services[kind]
    setServices((current) => ({ ...current, [kind]: service }))
    try {
      const response = await fetch('/api/profile/links', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, service }) })
      if (!response.ok || (await response.json() as { service?: unknown }).service !== service) throw new Error('The choice was not saved')
      return true
    } catch (error) {
      console.error('Error saving a preferred service:', error)
      if (latest.current[kind] === turn) setServices((current) => ({ ...current, [kind]: before }))
      return false
    }
  }, [services])

  const value = useMemo(() => ({ services, choose }), [services, choose])
  return <LinkServicesContext.Provider value={value}>{children}</LinkServicesContext.Provider>
}

export const useLinkServices = () => useContext(LinkServicesContext)

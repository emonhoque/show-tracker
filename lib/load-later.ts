'use client'

import { createElement, useEffect, useSyncExternalStore, type ComponentType } from 'react'

/*
 * Parts of the application shell that a page does not need to be shown or used: the account menu's items, the search dialog. Their code
 * comes once the page has loaded and the browser has nothing else to do, or at the first press, whichever is first. After that they are
 * ordinary components that render at once: a press opens them in the same moment (an iPhone shows its keyboard only for a field that
 * gets the focus during the tap itself).
 */

export interface LaterPart<P> {
  /** Renders nothing until its code is there. Mounted, it fetches the code by itself once the page has loaded. */
  Part: ComponentType<P>
  /** Fetches the code now (the first press). A failed load is forgotten, so the next press tries again. */
  load: () => Promise<unknown>
}

export function loadLater<P extends object>(fetchPart: () => Promise<ComponentType<P>>): LaterPart<P> {
  let loaded: ComponentType<P> | null = null
  let loading: Promise<unknown> | null = null
  const listeners = new Set<() => void>()
  const subscribe = (onChange: () => void) => { listeners.add(onChange); return () => { listeners.delete(onChange) } }
  const load = () => (loading ??= fetchPart().then(
    (component) => { loaded = component; listeners.forEach((notify) => notify()) },
    (error) => { loading = null; throw error },
  ))
  function Part(props: P) {
    const component = useSyncExternalStore(subscribe, () => loaded, () => null)
    const missing = component === null
    useEffect(() => (missing ? afterLoad(() => { load().catch(() => {}) }) : undefined), [missing])
    return component && createElement(component, props)
  }
  return { Part, load }
}

/** Runs once the page has loaded and the browser is idle. Returns what cancels it. */
export function afterLoad(run: () => void): () => void {
  let idle: number | undefined
  let timer: number | undefined
  const wait = () => {
    if (window.requestIdleCallback) idle = window.requestIdleCallback(run, { timeout: 4000 })
    else timer = window.setTimeout(run, 1200) // Safari
  }
  if (document.readyState === 'complete') wait()
  else window.addEventListener('load', wait, { once: true })
  return () => {
    window.removeEventListener('load', wait)
    if (idle !== undefined) window.cancelIdleCallback(idle)
    window.clearTimeout(timer)
  }
}

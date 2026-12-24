'use client'

import { useLayoutEffect, useState } from 'react'

type Actions = Record<string, (...args: never[]) => unknown>

function stand<T extends Actions>(actions: T) {
  let latest = actions
  const stable = Object.fromEntries(Object.keys(actions).map((name) => [name, (...args: never[]) => latest[name](...args)])) as T
  return { stable, update: (newer: T) => { latest = newer } }
}

/**
 * The same functions on every render, each calling the newest version of itself. For handing a page's handlers to a long list of
 * memoised rows: a row then renders again when its own data changes, not every time the page does. For event handlers only.
 */
export function useStableActions<T extends Actions>(actions: T): T {
  const [{ stable, update }] = useState(() => stand(actions))
  useLayoutEffect(() => update(actions))
  return stable
}

'use client'

import { useLayoutEffect, type RefObject } from 'react'

/** When this part of the page goes away with the focus inside it (the next show takes its place), the focus goes to the page, not nowhere. */
export function useFocusReturn(ref: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const element = ref.current
    return () => {
      if (!element?.contains(document.activeElement)) return
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) document.getElementById('main-content')?.focus({ preventScroll: true })
      })
    }
  }, [ref])
}

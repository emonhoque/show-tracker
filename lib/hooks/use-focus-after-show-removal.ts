'use client'

import { useRef } from 'react'

/**
 * Where the keyboard goes once a show's card has left the list with the menu button that removed it: to the card that takes its
 * place, or the one before it. Call `removed` while the card is still there, and give `onCloseAutoFocus` to the confirmation.
 */
export function useFocusAfterShowRemoval() {
  const next = useRef<HTMLElement | null>(null)
  return {
    removed(showId: string) {
      const cards = [...document.querySelectorAll<HTMLElement>('article[id^="show-"]')]
      const index = cards.findIndex((card) => card.id === `show-${showId}`)
      const neighbour = index < 0 ? null : cards[index + 1] ?? cards[index - 1]
      next.current = neighbour?.querySelector<HTMLElement>('a[href], button') ?? (index < 0 ? null : document.getElementById('main-content'))
    },
    onCloseAutoFocus(event: Event) {
      const target = next.current
      next.current = null
      if (!target?.isConnected) return
      event.preventDefault()
      target.focus({ preventScroll: true })
    },
  }
}

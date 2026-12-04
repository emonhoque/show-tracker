import type { MouseEvent } from 'react'

const interactiveTarget = [
  'a[href]', 'button', 'input', 'label', 'select', 'textarea', 'summary',
  '[contenteditable]:not([contenteditable="false"])',
  '[role="button"]', '[role="link"]', '[role="menuitem"]',
].join(', ')

export function isCompactCardSurfaceClick(event: MouseEvent<HTMLElement>) {
  const { currentTarget: card, target } = event
  // React portal events can bubble to the card even though the DOM target is elsewhere.
  if (event.defaultPrevented || event.detail > 1 || !(target instanceof Element) ||
      !card.contains(target)) return false

  // Only controls inside the article own the click. Its focusable tab panel
  // and other enclosing elements belong to the page, outside the card.
  const control = target.closest(interactiveTarget)
  if (control && control !== card && card.contains(control)) return false

  const selection = card.ownerDocument.getSelection()
  if (!selection || selection.isCollapsed) return true

  for (let index = 0; index < selection.rangeCount; index++) {
    if (selection.getRangeAt(index).intersectsNode(card)) return false
  }
  return true
}

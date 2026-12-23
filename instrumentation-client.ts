import { NAVIGATE_EVENT, type NavigateDetail } from '@/lib/navigation-event'

// The router's own hook for the start of every in-app navigation, before the server has answered. Nothing is measured or sent:
// it lets the bottom bar answer a tap at once and lets a page know where it was opened from (lib/navigation-history.ts).
export function onRouterTransitionStart(url: string, type: NavigateDetail['type']) {
  window.dispatchEvent(new CustomEvent<NavigateDetail>(NAVIGATE_EVENT, { detail: { url, type } }))
}

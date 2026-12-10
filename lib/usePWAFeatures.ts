import { useCallback, useEffect, useRef, useState } from 'react'

interface PullToRefreshState {
  isPulling: boolean
  pullDistance: number
  isRefreshing: boolean
}

const pullThreshold = 80
const maxPullDistance = 120
const refreshHoldMs = 1000

// A touch that begins inside one of these is the control's own gesture (a menu or dialog scroll, text selection, a
// slider), never a pull to refresh.
const ownGestureSelector = 'input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"], [role="listbox"], [data-no-pull-refresh]'

/** True when the touch started inside an element that can still scroll upward, so the pull belongs to it. */
function insideScrolledContainer(target: EventTarget | null) {
  for (let node = target instanceof Element ? target : null; node && node !== document.body; node = node.parentElement) {
    if (node.scrollTop > 0) return true
  }
  return false
}

/**
 * Installed-app behaviour: a pull-to-refresh gesture and a scroll-to-top button.
 *
 * The gesture is listened for on `document`, because the page content (not an overlay) receives the touches, and the
 * touchmove listener is non-passive so a pull from the very top can suppress the browser's own overscroll. Every
 * listener, timer and the display-mode query is released when the component unmounts or the app leaves standalone mode.
 * `onRefresh` is read through a ref, so a new callback each render never re-registers the listeners.
 */
export function usePWAFeatures(onRefresh?: () => void) {
  const [isPWA, setIsPWA] = useState(false)
  const [pullToRefreshState, setPullToRefreshState] = useState<PullToRefreshState>({
    isPulling: false,
    pullDistance: 0,
    isRefreshing: false,
  })
  const onRefreshRef = useRef(onRefresh)
  useEffect(() => { onRefreshRef.current = onRefresh }, [onRefresh])

  // Detect whether the app is running installed (standalone) and follow changes to that.
  useEffect(() => {
    const query = window.matchMedia('(display-mode: standalone)')
    const check = () => {
      const iosStandalone = (window.navigator as Navigator & { standalone?: boolean }).standalone === true
      setIsPWA(query.matches || iosStandalone)
    }
    check()
    query.addEventListener('change', check)
    return () => query.removeEventListener('change', check)
  }, [])

  useEffect(() => {
    if (!isPWA) return

    let startY = 0
    let distance = 0
    let pulling = false
    let refreshing = false
    let resetTimer: ReturnType<typeof setTimeout> | undefined

    const cancelPull = () => {
      pulling = false
      distance = 0
      setPullToRefreshState((prev) => (prev.isRefreshing ? { ...prev, isPulling: false } : { isPulling: false, pullDistance: 0, isRefreshing: false }))
    }

    const onTouchStart = (event: TouchEvent) => {
      if (refreshing || event.touches.length !== 1 || window.scrollY > 0) return
      if (document.querySelector('[role="dialog"][data-state="open"]')) return
      const target = event.target
      if (target instanceof Element && target.closest(ownGestureSelector)) return
      if (insideScrolledContainer(target)) return
      startY = event.touches[0].clientY
      distance = 0
      pulling = true
      setPullToRefreshState((prev) => ({ ...prev, isPulling: true }))
    }

    const onTouchMove = (event: TouchEvent) => {
      if (!pulling) return
      if (window.scrollY > 0 || event.touches.length !== 1) { cancelPull(); return }
      const pulled = event.touches[0].clientY - startY
      if (pulled <= 0) {
        if (distance !== 0) { distance = 0; setPullToRefreshState((prev) => ({ ...prev, pullDistance: 0 })) }
        return
      }
      distance = Math.min(pulled, maxPullDistance)
      setPullToRefreshState((prev) => ({ ...prev, pullDistance: distance }))
      // Only a pull that began at the very top is taken over; an ordinary scroll is never prevented.
      if (event.cancelable) event.preventDefault()
    }

    const onTouchEnd = () => {
      if (!pulling) return
      const reached = distance >= pullThreshold
      pulling = false
      if (reached && onRefreshRef.current) {
        refreshing = true
        setPullToRefreshState({ isPulling: false, pullDistance: distance, isRefreshing: true })
        onRefreshRef.current()
        resetTimer = setTimeout(() => {
          refreshing = false
          distance = 0
          setPullToRefreshState({ isPulling: false, pullDistance: 0, isRefreshing: false })
        }, refreshHoldMs)
      } else {
        distance = 0
        setPullToRefreshState({ isPulling: false, pullDistance: 0, isRefreshing: false })
      }
    }

    document.addEventListener('touchstart', onTouchStart, { passive: true })
    document.addEventListener('touchmove', onTouchMove, { passive: false })
    document.addEventListener('touchend', onTouchEnd, { passive: true })
    document.addEventListener('touchcancel', cancelPull, { passive: true })
    return () => {
      document.removeEventListener('touchstart', onTouchStart)
      document.removeEventListener('touchmove', onTouchMove)
      document.removeEventListener('touchend', onTouchEnd)
      document.removeEventListener('touchcancel', cancelPull)
      if (resetTimer) clearTimeout(resetTimer)
    }
  }, [isPWA])

  const scrollToTop = useCallback(() => {
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }, [])

  return { isPWA, pullToRefreshState, scrollToTop }
}

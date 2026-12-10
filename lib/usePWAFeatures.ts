import { useCallback, useEffect, useRef, useState } from 'react'

interface PullToRefreshState {
  isPulling: boolean
  pullDistance: number
  isRefreshing: boolean
}

const idleState: PullToRefreshState = { isPulling: false, pullDistance: 0, isRefreshing: false }

const pullThreshold = 80
const maxPullDistance = 120
const refreshHoldMs = 1000
/** Movement (px) a touch must make before its direction is decided; smaller wobble never claims or rejects a gesture. */
const directionSlop = 10
/** A pull is claimed only when it travels at least this much further down than sideways, so diagonal swipes stay native. */
const verticalBias = 1.5

// A touch that begins inside one of these is the control's own gesture (a menu or dialog scroll, text selection, a
// slider), never a pull to refresh.
const ownGestureSelector = 'input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"], [role="listbox"], [data-no-pull-refresh]'
// An overlay that is open now. Checked at the start and again on every move, so one opening mid-gesture ends the pull.
const openOverlaySelector = '[role="dialog"][data-state="open"], [role="menu"][data-state="open"], [role="listbox"][data-state="open"], [aria-modal="true"]'

/**
 * True when the touch started inside an element that owns the vertical gesture: one that is scrolled down (so the pull
 * scrolls it back up), or a scroller that deliberately keeps its overscroll to itself (`overscroll-behavior: contain`).
 * A scroller resting at its top without that opt-out chains to the page as usual, so a pull from it still refreshes.
 */
function insideOwnVerticalScroller(target: EventTarget | null) {
  for (let node = target instanceof Element ? target : null; node && node !== document.body; node = node.parentElement) {
    if (node.scrollTop > 0) return true
    const style = window.getComputedStyle(node)
    const scrolls = /auto|scroll|overlay/.test(style.overflowY) && node.scrollHeight > node.clientHeight
    if (scrolls && /contain|none/.test(style.overscrollBehaviorY)) return true
  }
  return false
}

/**
 * Installed-app behaviour: a pull-to-refresh gesture and a scroll-to-top button.
 *
 * The gesture is listened for on `document`, because the page content (not an overlay) receives the touches, and the
 * touchmove listener is non-passive so a pull from the very top can suppress the browser's own overscroll.
 *
 * Ownership: a touch is only *tracked* at first. Once it has moved past a small slop its direction is decided once and
 * kept until the finger lifts: mostly downward means a pull (and only then is native scrolling suppressed); anything
 * else, including a sideways swipe with incidental downward drift or an upward motion that later reverses, stays with
 * the browser. A second finger, a touchcancel, the page scrolling, or an overlay opening ends the gesture. The pull is
 * not claimed at all on a page that gives no `onRefresh`.
 *
 * Every listener, timer and the display-mode query is released when the component unmounts or the app leaves
 * standalone mode, and any pull or refresh in progress is reset. `onRefresh` is read through a ref, so a new callback
 * each render never re-registers the listeners.
 */
export function usePWAFeatures(onRefresh?: () => void) {
  const [isPWA, setIsPWA] = useState(false)
  const [pullToRefreshState, setPullToRefreshState] = useState<PullToRefreshState>(idleState)
  const onRefreshRef = useRef(onRefresh)
  useEffect(() => { onRefreshRef.current = onRefresh }, [onRefresh])

  // Detect whether the app is running installed (standalone) and follow changes to that.
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const query = window.matchMedia('(display-mode: standalone)')
    const check = () => {
      const iosStandalone = (window.navigator as Navigator & { standalone?: boolean }).standalone === true
      setIsPWA(query.matches || iosStandalone)
    }
    check()
    // Older Safari only knows addListener.
    if (typeof query.addEventListener === 'function') {
      query.addEventListener('change', check)
      return () => query.removeEventListener('change', check)
    }
    query.addListener?.(check)
    return () => query.removeListener?.(check)
  }, [])

  useEffect(() => {
    if (!isPWA) return

    // idle: no touch. tracking: one finger down, direction undecided. pulling: claimed as a pull.
    // ignored: this touch belongs to the browser or another control until every finger lifts.
    let phase: 'idle' | 'tracking' | 'pulling' | 'ignored' = 'idle'
    let startX = 0
    let startY = 0
    let distance = 0
    let refreshing = false
    let resetTimer: ReturnType<typeof setTimeout> | undefined

    const releaseGesture = () => {
      phase = 'ignored'
      distance = 0
      setPullToRefreshState((prev) => (prev.isRefreshing ? { ...prev, isPulling: false } : idleState))
    }

    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length > 1) {
        // A second finger (pinch, two-finger scroll) is never a pull, and ends one that was under way.
        if (phase === 'tracking' || phase === 'pulling') releaseGesture()
        else phase = 'ignored'
        return
      }
      phase = 'ignored'
      if (refreshing || !onRefreshRef.current || window.scrollY > 0) return
      if (document.querySelector(openOverlaySelector)) return
      const target = event.target
      if (target instanceof Element && target.closest(ownGestureSelector)) return
      if (insideOwnVerticalScroller(target)) return
      startX = event.touches[0].clientX
      startY = event.touches[0].clientY
      distance = 0
      phase = 'tracking'
    }

    const onTouchMove = (event: TouchEvent) => {
      if (phase !== 'tracking' && phase !== 'pulling') return
      if (window.scrollY > 0 || event.touches.length !== 1 || document.querySelector(openOverlaySelector)) { releaseGesture(); return }
      const deltaX = event.touches[0].clientX - startX
      const deltaY = event.touches[0].clientY - startY

      if (phase === 'tracking') {
        if (Math.max(Math.abs(deltaX), Math.abs(deltaY)) < directionSlop) return
        // Decide once. Downward and mostly vertical is a pull; sideways, diagonal or upward is not, and stays that way
        // for the rest of this touch even if it later turns downward.
        if (deltaY > 0 && deltaY >= Math.abs(deltaX) * verticalBias) {
          phase = 'pulling'
          setPullToRefreshState((prev) => ({ ...prev, isPulling: true }))
        } else {
          phase = 'ignored'
          return
        }
      }

      if (deltaY <= 0) {
        if (distance !== 0) { distance = 0; setPullToRefreshState((prev) => ({ ...prev, pullDistance: 0 })) }
        return
      }
      distance = Math.min(deltaY, maxPullDistance)
      setPullToRefreshState((prev) => ({ ...prev, pullDistance: distance }))
      // Only a gesture already decided to be a pull from the very top is taken over; an ordinary scroll never is.
      if (event.cancelable) event.preventDefault()
    }

    const onTouchEnd = (event: TouchEvent) => {
      if (event.touches && event.touches.length > 0) return
      const wasPulling = phase === 'pulling'
      phase = 'idle'
      if (!wasPulling) return
      // The checks made on every move are repeated at the end: an overlay can open, or the page can leave its top position,
      // after the final touchmove and before the finger lifts. Then there is no pull to complete.
      const stillAtTop = window.scrollY <= 0 && !document.querySelector(openOverlaySelector)
      const reached = stillAtTop && distance >= pullThreshold
      const refresh = onRefreshRef.current
      if (reached && refresh && !refreshing) {
        refreshing = true
        setPullToRefreshState({ isPulling: false, pullDistance: distance, isRefreshing: true })
        // The hold timer is set before the callback runs so a throwing refresh can never leave the gesture locked.
        resetTimer = setTimeout(() => {
          refreshing = false
          distance = 0
          setPullToRefreshState(idleState)
        }, refreshHoldMs)
        refresh()
      } else {
        distance = 0
        setPullToRefreshState((prev) => (prev.isRefreshing ? { ...prev, isPulling: false } : idleState))
      }
    }

    const onTouchCancel = () => {
      const wasActive = phase === 'tracking' || phase === 'pulling'
      phase = 'idle'
      distance = 0
      if (wasActive) setPullToRefreshState((prev) => (prev.isRefreshing ? { ...prev, isPulling: false } : idleState))
    }

    document.addEventListener('touchstart', onTouchStart, { passive: true })
    document.addEventListener('touchmove', onTouchMove, { passive: false })
    document.addEventListener('touchend', onTouchEnd, { passive: true })
    document.addEventListener('touchcancel', onTouchCancel, { passive: true })
    return () => {
      document.removeEventListener('touchstart', onTouchStart)
      document.removeEventListener('touchmove', onTouchMove)
      document.removeEventListener('touchend', onTouchEnd)
      document.removeEventListener('touchcancel', onTouchCancel)
      if (resetTimer) clearTimeout(resetTimer)
      // Leaving standalone mode (or unmounting) mid-gesture or mid-refresh must not leave the indicator stuck on screen.
      setPullToRefreshState(idleState)
    }
  }, [isPWA])

  const scrollToTop = useCallback(() => {
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }, [])

  return { isPWA, pullToRefreshState, scrollToTop }
}

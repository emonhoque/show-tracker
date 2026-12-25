/*
 * Shared motion values (WS-M, FT-0268). The same three durations and three easings exist as CSS custom properties in
 * app/globals.css (--motion-fast, --motion-base, --motion-slow, --ease-standard, --ease-emphasized, --ease-spring); this file
 * is for script that drives a Web Animation. Nothing in the interface moves for longer than MOTION.slow, with two long-standing
 * exceptions that stay as they are: the bottom bar's gliding indicator (420 ms) and the installed app's launch animation. The
 * medals on the Badges page are the third (the owner's design, V2.2): a medal turning, arriving, and falling into its drawer.
 * With reduced motion on, the CSS properties become instant and script must not animate at all (prefersReducedMotion).
 */

export const MOTION = { fast: 120, base: 200, slow: 320 } as const

export const EASE = {
  standard: 'cubic-bezier(0.2, 0, 0, 1)',
  emphasized: 'cubic-bezier(0.22, 1, 0.36, 1)',
  spring: 'cubic-bezier(0.34, 1.4, 0.64, 1)',
} as const

/** True when the device asks for less motion, or when the browser cannot say (server rendering: nothing animates there). */
export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/** The longest a movement waits for its pictures and for the page. */
const READY_LIMIT_MS = 900
/** Three pictures in a row in time: a page in Low Power Mode draws one every 33 ms, so this is above that. */
const CALM_FRAME_MS = 45

/**
 * Starts a movement when nothing is left to do for it: `after` milliseconds have passed (whatever fades before it is gone), every
 * picture of `element` that is on the screen is decoded, and the page has drawn three frames in time. So its first and fastest frames
 * do not compete with the work that brought it on screen. It starts at the latest after `most`. Returns the way to call it off.
 */
export function whenReadyToMove(element: HTMLElement, after: number, start: () => void, most: number = READY_LIMIT_MS): () => void {
  let over = false
  let frame = 0
  const end = () => { over = true; window.clearTimeout(limit); window.cancelAnimationFrame(frame) }
  const go = () => { if (!over) { end(); start() } }
  const limit = window.setTimeout(go, Math.max(after, most))
  const pictures = [...element.querySelectorAll('img')].filter((picture) => {
    const { top, bottom } = picture.getBoundingClientRect()
    return bottom > 0 && top < window.innerHeight
  }).map((picture) => {
    picture.loading = 'eager'
    return picture.decode?.().catch(() => {})
  })
  void Promise.all([new Promise((resolve) => window.setTimeout(resolve, after)), ...pictures]).then(() => {
    let last = 0
    let calm = 0
    const look = (now: number) => {
      calm = last && now - last < CALM_FRAME_MS ? calm + 1 : 0
      last = now
      if (calm >= 3) go()
      else frame = window.requestAnimationFrame(look)
    }
    if (!over) frame = window.requestAnimationFrame(look)
  })
  return end
}

/**
 * Open or close a section's body by animating its height, padding, top border and opacity (a Web Animation, so nothing is left
 * in the element's style). The element must be displayed for the whole animation: the caller keeps it displayed until `done`.
 * Returns false (and animates nothing) with reduced motion or where the browser cannot animate, so the caller changes state at once.
 */
export function animateSection(element: HTMLElement, direction: 'open' | 'close', done: () => void): boolean {
  if (prefersReducedMotion() || typeof element.animate !== 'function') return false
  // A finished closing animation stays in place (fill forwards) while the panel is hidden; clear it before the next one.
  element.getAnimations().forEach((running) => running.cancel())
  const style = getComputedStyle(element)
  const full = {
    height: `${element.offsetHeight}px`,
    paddingTop: style.paddingTop,
    paddingBottom: style.paddingBottom,
    borderTopWidth: style.borderTopWidth,
    opacity: '1',
  }
  const none = { height: '0px', paddingTop: '0px', paddingBottom: '0px', borderTopWidth: '0px', opacity: '0' }
  const animation = element.animate(direction === 'open' ? [none, full] : [full, none], {
    duration: MOTION.base,
    easing: EASE.standard,
    fill: direction === 'close' ? 'forwards' : 'none',
  })
  element.style.overflow = 'hidden'
  const settle = () => { element.style.overflow = ''; done() }
  animation.onfinish = settle
  animation.oncancel = settle
  return true
}

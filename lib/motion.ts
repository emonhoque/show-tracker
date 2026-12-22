/*
 * Shared motion values (WS-M, FT-0268). The same three durations and three easings exist as CSS custom properties in
 * app/globals.css (--motion-fast, --motion-base, --motion-slow, --ease-standard, --ease-emphasized, --ease-spring); this file
 * is for script that drives a Web Animation. Nothing in the interface moves for longer than MOTION.slow, with two long-standing
 * exceptions that stay as they are: the bottom bar's gliding indicator (420 ms) and the installed app's launch animation.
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

// A short burst of confetti (FT-0322). No dependency: a few dozen small pieces animated with the Web Animations API on a
// fixed, click-through layer that removes itself. Colours come from the theme's own tokens, so it suits every theme and
// both appearances. Nothing is drawn for a member who asks for reduced motion (the caller's own confirmation is still shown).

const PIECES = 36
const DURATION_MS = 1600
const COLOURS = ['var(--primary-fill)', 'var(--color-success)', 'var(--color-warning)', 'var(--color-rsvp-going)', 'var(--primary)']

/** Whether a celebration may play at all. */
export const confettiAllowed = (): boolean =>
  typeof document !== 'undefined' && typeof window.matchMedia === 'function'
  && !window.matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * Bursts confetti upward from `origin` (the centre of that element), or from the bottom centre of the screen. Returns
 * false, and draws nothing, when motion is reduced or the browser cannot animate.
 */
export function fireConfetti(origin?: Element | null): boolean {
  if (!confettiAllowed() || typeof Element.prototype.animate !== 'function') return false
  const box = origin?.getBoundingClientRect()
  const x = box ? box.left + box.width / 2 : window.innerWidth / 2
  const y = box ? box.top + box.height / 2 : window.innerHeight * 0.75
  const layer = document.createElement('div')
  layer.setAttribute('aria-hidden', 'true')
  layer.dataset.slot = 'confetti'
  layer.style.cssText = 'position:fixed;inset:0;z-index:60;pointer-events:none;overflow:hidden'
  for (let i = 0; i < PIECES; i += 1) {
    const piece = document.createElement('span')
    const size = 6 + Math.random() * 6
    piece.style.cssText = `position:absolute;left:${x}px;top:${y}px;width:${size}px;height:${size * (Math.random() > 0.5 ? 1 : 0.5)}px;`
      + `background:${COLOURS[i % COLOURS.length]};border-radius:${Math.random() > 0.5 ? '50%' : '2px'};opacity:0`
    const angle = (-90 + (Math.random() - 0.5) * 120) * (Math.PI / 180)
    const speed = 120 + Math.random() * 220
    const dx = Math.cos(angle) * speed
    const dy = Math.sin(angle) * speed
    const spin = (Math.random() - 0.5) * 900
    piece.animate([
      { transform: 'translate(0,0) rotate(0deg)', opacity: 1 },
      { transform: `translate(${dx}px,${dy}px) rotate(${spin / 2}deg)`, opacity: 1, offset: 0.45 },
      { transform: `translate(${dx * 1.3}px,${dy + 260}px) rotate(${spin}deg)`, opacity: 0 },
    ], { duration: DURATION_MS * (0.75 + Math.random() * 0.25), easing: 'cubic-bezier(.2,.7,.4,1)', fill: 'forwards' })
    layer.appendChild(piece)
  }
  document.body.appendChild(layer)
  window.setTimeout(() => layer.remove(), DURATION_MS + 100)
  return true
}

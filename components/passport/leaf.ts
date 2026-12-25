// The shape of a turning page: narrow strips along one curve, so paper bends and a cover does not. Pure numbers; engine.ts moves the DOM.

export const PAPER_LAG = 0.46
const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t))
/** The angle of the leaf at `along` (0 at the spine, 1 at the free edge) when the turn is `p` done. */
export const angleAt = (p: number, along: number, rigid: boolean) => Math.PI * (rigid ? p : smooth(p * (1 + PAPER_LAG) - PAPER_LAG * (1 - along)))
/** Where the free edge stands, from 1 (flat on the right) to -1 (flat on the left). */
export function edgeOf(p: number, strips: number, rigid: boolean): number {
  let x = 0
  for (let i = 0; i < strips; i++) x += Math.cos(angleAt(p, (i + 0.5) / strips, rigid)) / strips
  return x
}
/** How far the turn is when the free edge is held at `x`. */
export function progressFor(x: number, strips: number, rigid: boolean): number {
  let a = 0, b = 1
  for (let i = 0; i < 18; i++) { const m = (a + b) / 2; if (edgeOf(m, strips, rigid) > x) a = m; else b = m }
  return (a + b) / 2
}
export const shade = (angle: number) => 0.46 * Math.pow(Math.max(0, Math.sin(angle)), 1.3)
export const easeInOut = (k: number) => (k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2)
export const easeOut = (k: number) => 1 - Math.pow(1 - k, 3)
export { smooth }

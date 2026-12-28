import { canvasOf, penOf } from '@/lib/journal/draw/canvas'
import type { Editor } from './session'
import type { Stage } from './stage'

// Photos, words and stickers can be pulled out of their lists onto the card. A mouse pulls anything; a finger only photos, and only upwards,
// because the lists themselves are scrolled with it.

const FAR = 10

export function letPull(root: HTMLElement, editor: Editor, stage: () => Stage | null): () => void {
  const off = new AbortController(), { signal } = off
  let pull: { tile: HTMLElement; x: number; y: number; pointer: number; touch: boolean; ghost?: HTMLCanvasElement } | null = null
  let pulled = false
  root.addEventListener('pointerdown', (event) => {
    const tile = (event.target as HTMLElement).closest<HTMLElement>('[data-pull]'), touch = event.pointerType !== 'mouse'
    if (tile && !event.button && (!touch || tile.dataset.pull === 'photo')) pull = { tile, x: event.clientX, y: event.clientY, pointer: event.pointerId, touch }
  }, { signal })
  root.addEventListener('pointermove', (event) => {
    if (!pull || event.pointerId !== pull.pointer) return
    if (!pull.ghost) {
      const dx = event.clientX - pull.x, dy = event.clientY - pull.y
      if (Math.hypot(dx, dy) < FAR || (pull.touch && (Math.abs(dy) < Math.abs(dx) || dy > 0))) return
      const picture = pull.tile.querySelector('canvas'), ghost = pull.ghost = canvasOf(picture?.width ?? 1, picture?.height ?? 1)
      if (picture) penOf(ghost).drawImage(picture, 0, 0)
      ghost.className = 'jc-ghost'
      document.body.append(ghost)
      try { pull.tile.setPointerCapture(event.pointerId) } catch { /* gone already */ }
    }
    pull.ghost.style.left = `${event.clientX}px`
    pull.ghost.style.top = `${event.clientY}px`
    if (pull.tile.dataset.pull === 'photo') stage()?.hold(stage()!.photoAt(event.clientX, event.clientY, true))
  }, { signal })
  root.addEventListener('touchmove', (event) => { if (pull?.ghost && event.cancelable) event.preventDefault() }, { signal, passive: false })
  const end = (event: PointerEvent) => {
    if (!pull || event.pointerId !== pull.pointer) return
    const { tile, ghost } = pull, here = stage()
    pull = null
    if (!ghost) return
    ghost.remove()
    here?.hold(null)
    pulled = true
    setTimeout(() => { pulled = false }, 80)
    const at = event.type === 'pointerup' ? here?.spotAt(event.clientX, event.clientY) : null, value = tile.dataset.value ?? ''
    if (!at) return
    if (tile.dataset.pull === 'photo') void editor.usePhoto(value, here!.photoAt(event.clientX, event.clientY, true) ?? undefined, at)
    else if (tile.dataset.pull === 'mark') editor.addSticker(value, at)
    else editor.addWords(Number(value), at)
  }
  root.addEventListener('pointerup', end, { signal })
  root.addEventListener('pointercancel', end, { signal })
  // The release of a pull is not also a tap on its tile.
  root.addEventListener('click', (event) => { if (pulled) { event.preventDefault(); event.stopPropagation() } }, { signal, capture: true })
  return () => { off.abort(); pull?.ghost?.remove() }
}

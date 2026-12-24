// The booklet's pictures: stamps drawn one at a time in short slices, so a turning page is never held up, and the line prints. Everything
// is a blob address of this page, released when the booklet goes.

import { grainTile, printKey, printMarkup, type FixedPrint } from '@/components/passport/print'
import { drawStamp, type StampFonts } from '@/components/passport/stamp-art'
import type { BookStamp } from '@/lib/passport-book'
import type { PagePrint } from '@/lib/passport-print'

export class Pictures {
  private stamps = new Map<string, string>()
  private prints = new Map<string, string>()
  /** Kept so that a print is decoded before its page is first turned. */
  private warmed: HTMLImageElement[] = []
  private queue: BookStamp[] = []
  private current: { stamp: BookStamp; steps: Generator<void, HTMLCanvasElement | null> } | null = null
  private timer: ReturnType<typeof setTimeout> | undefined
  private waiters = new Map<string, (() => void)[]>()
  private gone = false
  private scale = 3
  /** While a page moves, less of each frame is taken. */
  moving = false

  /** Stamps are drawn on a canvas, which does not wait for a font by itself. */
  private lettered = false

  constructor(private fonts: StampFonts, lettering: Promise<unknown>, private onDrawn: (stamp: BookStamp, url: string) => void) {
    void lettering.then(() => { this.lettered = true; if (this.queue.length) this.wake() })
  }

  /** Pixels per page unit: enough for the screen, never more than three. */
  setScale(unit: number) { this.scale = Math.min(3, Math.max(2, Math.ceil(unit * (window.devicePixelRatio || 1) * 4) / 4)) }

  stamp(stamp: BookStamp): string | undefined { return this.stamps.get(stamp.key) }

  /** The stamps to draw, most wanted first. Anything asked for earlier and no longer wanted is dropped. */
  want(stamps: readonly BookStamp[]) {
    this.queue = stamps.filter((stamp) => !stamp.planned && !this.stamps.has(stamp.key) && this.current?.stamp.key !== stamp.key)
    this.wake()
  }

  /** Resolves when the stamp is drawn (at once when it is). */
  ready(stamp: BookStamp): Promise<void> {
    if (this.stamps.has(stamp.key)) return Promise.resolve()
    if (this.current?.stamp.key !== stamp.key) this.queue = [stamp, ...this.queue.filter((other) => other.key !== stamp.key)]
    this.wake()
    return new Promise((resolve) => this.waiters.set(stamp.key, [...(this.waiters.get(stamp.key) ?? []), resolve]))
  }

  private wake() { if (!this.timer && !this.gone && this.lettered) this.timer = setTimeout(this.work, 0) }

  private work = () => {
    this.timer = undefined
    if (this.gone) return
    const until = performance.now() + (this.moving ? 3 : 9)
    while (performance.now() < until) {
      if (!this.current) {
        const stamp = this.queue.shift()
        if (!stamp) return
        this.current = { stamp, steps: drawStamp(stamp, this.fonts, this.scale) }
      }
      const { stamp, steps } = this.current
      const step = steps.next()
      if (!step.done) continue
      this.current = null
      const finish = (blob: Blob | null) => {
        if (this.gone) return
        if (blob) { const url = URL.createObjectURL(blob); this.stamps.set(stamp.key, url); this.onDrawn(stamp, url) }
        this.waiters.get(stamp.key)?.forEach((resolve) => resolve())
        this.waiters.delete(stamp.key)
      }
      if (step.value) step.value.toBlob(finish, 'image/png')
      else finish(null)
      break
    }
    this.timer = setTimeout(this.work, this.moving ? 12 : 0)
  }

  /** A CSS image for a page's print. */
  print = (print: PagePrint | FixedPrint): string => {
    const key = typeof print === 'string' ? print : printKey(print)
    let url = this.prints.get(key)
    if (!url) {
      url = URL.createObjectURL(new Blob([printMarkup(print)], { type: 'image/svg+xml' }))
      this.prints.set(key, url)
      const image = new Image()
      image.src = url
      this.warmed.push(image)
    }
    return `url("${url}")`
  }

  tile(name: string, size: number, strength: number, cell: number, seed: number, done: (image: string) => void) {
    grainTile(size, strength, cell, seed).toBlob((blob) => {
      if (this.gone || !blob) return
      const url = URL.createObjectURL(blob)
      this.prints.set(name, url)
      done(`url("${url}")`)
    }, 'image/png')
  }

  destroy() {
    this.gone = true
    clearTimeout(this.timer)
    this.queue = []
    this.current = null
    for (const url of [...this.stamps.values(), ...this.prints.values()]) URL.revokeObjectURL(url)
    this.stamps.clear(); this.prints.clear(); this.waiters.clear()
    this.warmed = []
  }
}

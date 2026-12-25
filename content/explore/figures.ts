// A picture for a guide (WS-L). The file is public/explore/<id>.webp, made by scripts/explore-capture.mjs from the Demo's fictional
// data in Dark Mode; its size comes from content/explore/figure-sizes.json, which that script writes, so the page reserves the room
// before the picture loads. A test checks that every picture a guide names exists and has the size stated here.
import type { ExploreFigure } from '@/lib/explore/catalog'
import sizes from './figure-sizes.json' with { type: 'json' }

const known = sizes as Record<string, { width: number; height: number } | undefined>

export function figure(id: string, alt: string, caption?: string): ExploreFigure {
  const size = known[id]
  if (!size) throw new Error(`No capture named ${id}: run scripts/explore-capture.mjs.`)
  return { src: `/explore/${id}.webp`, alt, caption, width: size.width, height: size.height }
}

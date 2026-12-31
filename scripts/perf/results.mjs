// Where results go. Apart from lib.mjs, which needs a seeded stack, so that what reads only files works without one.
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { DIR } from './stack.mjs'

export const RESULTS = process.env.PERF_RESULTS ?? path.join(DIR, 'results')
/** Whether this file was started itself, not read by another. */
export const isMain = (url) => url === pathToFileURL(process.argv[1]).href
export function writeResult(name, data) {
  fs.mkdirSync(RESULTS, { recursive: true })
  fs.writeFileSync(path.join(RESULTS, `${name}.json`), JSON.stringify({ at: new Date().toISOString(), ...data }, null, 1))
}

/** How much the memory still held grows per 1,000 requests, over the second half: the first fills what is kept on purpose. */
export function slopeOf(points) {
  const half = points.slice(Math.floor(points.length / 2))
  const [mx, my] = ['requests', 'heap'].map((key) => half.reduce((sum, p) => sum + p[key], 0) / half.length)
  const over = half.reduce((sum, p) => sum + (p.requests - mx) ** 2, 0)
  return over === 0 ? 0 : Math.round(half.reduce((sum, p) => sum + (p.requests - mx) * (p.heap - my), 0) / over * 1000 * 100) / 100
}

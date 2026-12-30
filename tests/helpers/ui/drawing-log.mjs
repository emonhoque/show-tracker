// A canvas that writes down everything that is drawn on it, for tests that hold a released drawing to what it was. Every call and every changed setting
// is part of the log, also those of the canvases a drawing makes on its way. Letters have a fixed width, so nothing depends on fonts or on the machine.
import { createHash } from 'node:crypto'

const round = (value) => (typeof value === 'number' ? Math.round(value * 100) / 100 + 0 : value)

function pen(canvas, log) {
  const state = { font: '10px x', letterSpacing: '0px', lineWidth: 1, globalAlpha: 1 }, saved = []
  let m = [1, 0, 0, 1, 0, 0]
  const by = ([a, b, c, d, e, f]) => { const [A, B, C, D, E, F] = m; m = [A * a + C * b, B * a + D * b, A * c + C * d, B * c + D * d, A * e + C * f + E, B * e + D * f + F] }
  const say = (value) => (typeof value === 'object' && value !== null ? (value.named ?? value.constructor.name) : round(value))
  const gradient = (kind) => (...line) => { const stops = [], one = { get named() { return `${kind}(${line.map(round)};${stops})` }, addColorStop: (at, color) => { stops.push(`${round(at)} ${color}`) } }; return one }
  const known = {
    canvas,
    getTransform: () => ({ a: m[0], b: m[1], c: m[2], d: m[3], e: m[4], f: m[5] }),
    measureText: (text) => { const size = Number(/([\d.]+)px/.exec(state.font)[1]), width = [...text].length * (size * 0.5 + parseFloat(state.letterSpacing)); return { width, actualBoundingBoxLeft: 0, actualBoundingBoxRight: width, actualBoundingBoxAscent: size * 0.74, actualBoundingBoxDescent: size * 0.2, fontBoundingBoxAscent: size * 0.9, fontBoundingBoxDescent: size * 0.25 } },
    createLinearGradient: gradient('line'), createRadialGradient: gradient('round'), createConicGradient: gradient('cone'), createPattern: (from) => ({ named: `pattern of ${say(from)}` }),
    createImageData: (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
    getImageData: (x, y, width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
    putImageData: ({ data }, ...at) => { log.push(`pixels ${createHash('sha256').update(data).digest('hex').slice(0, 12)} ${at.map(round)}`) },
  }
  const moves = { save: () => { saved.push([{ ...state }, m]) }, restore: () => { const was = saved.pop(); if (was) { Object.assign(state, was[0]); m = was[1] } }, translate: (e, f) => by([1, 0, 0, 1, e, f]), scale: (a, d) => by([a, 0, 0, d, 0, 0]),
    rotate: (turn) => by([Math.cos(turn), Math.sin(turn), -Math.sin(turn), Math.cos(turn), 0, 0]), transform: (...by6) => by(by6), setTransform: (...to) => { m = to.length === 6 ? to : [1, 0, 0, 1, 0, 0] } }
  return new Proxy(state, {
    get: (_, name) => known[name] ?? (name in state ? state[name] : (...args) => { moves[name]?.(...args); log.push(`${String(name)} ${args.map(say)}`) }),
    set: (_, name, value) => { state[name] = value; log.push(`${String(name)}=${say(value)}`); return true },
  })
}

function paper(log) {
  let own
  const canvas = { width: 300, height: 150, getContext: () => (own ??= pen(canvas, log)), get named() { return `canvas ${canvas.width}x${canvas.height}` } }
  return canvas
}

/** Runs `draw` with a browser whose canvases write to one log, and answers what it wrote, as one short number. */
export function drawn(draw) {
  const log = [], { document, Path2D } = globalThis
  globalThis.Path2D = class { constructor(line) { this.named = `path ${line}` } }
  globalThis.document = { createElement: (tag) => { if (tag !== 'canvas') throw new Error(tag); return paper(log) } }
  try { draw(paper(log).getContext()) } finally { Object.assign(globalThis, { document, Path2D }) }
  return { log, mark: createHash('sha256').update(log.join('\n')).digest('hex').slice(0, 16) }
}

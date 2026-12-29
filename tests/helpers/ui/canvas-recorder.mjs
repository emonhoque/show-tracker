// A recording canvas for the artwork layout tests (show and Recap).

class Gradient {
  stops = []
  constructor(line) { this.line = line }
  addColorStop(at, color) { this.stops.push([at, color]) }
}

/** A canvas that records ink boxes. Glyphs are 0.6em wide, wider than Satoshi sets them. Stroked lines drawn between a
 *  save() and its restore() are one mark (the Tally mark, DEC-500): its strokes, colour and ink box, round caps included. */
export function recorder() {
  const log = []
  const texts = []
  const images = []
  const marks = []
  const groups = []
  let path = []
  let band = null
  const ctx = {
    font: '10px x', letterSpacing: '0px', textAlign: 'left', fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, lineCap: 'butt',
    measureText(text) {
      const size = Number(/([\d.]+)px/.exec(this.font)[1])
      const width = Array.from(text).length * (size * 0.6 + parseFloat(this.letterSpacing))
      return { width, actualBoundingBoxAscent: size * 0.74, actualBoundingBoxDescent: size * (/[gjpqy,]/.test(text) ? 0.22 : 0.02) }
    },
    fillText(text, x, y) {
      const m = this.measureText(text)
      const left = this.textAlign === 'center' ? x - m.width / 2 : x
      texts.push({ text, size: Number(/([\d.]+)px/.exec(this.font)[1]), color: this.fillStyle, left, right: left + m.width, top: y - m.actualBoundingBoxAscent, bottom: y + m.actualBoundingBoxDescent })
      log.push(['text', text, Math.round(x), Math.round(y), this.font, this.fillStyle])
    },
    // A cropped picture gives its source box first; where it lands is always the last four.
    drawImage(image, ...box) { const [x, y, w, h] = box.slice(-4); images.push({ image, left: x, top: y, right: x + w, bottom: y + h, w, h }); log.push(['image', x, y, w, h]) },
    fillRect(x, y, w, h) { if (x === 0 && y > 0) band = y; log.push(['rect', Math.round(x), Math.round(y), Math.round(w), Math.round(h), this.fillStyle]) },
    save() { groups.push([]) },
    restore() {
      const strokes = groups.pop()
      if (!strokes?.length) return
      const box = (edge, pick) => edge(...strokes.flatMap((s) => s.points.map(pick).map((v) => v + (edge === Math.min ? -1 : 1) * s.width / 2)))
      marks.push({ strokes, color: strokes[0].color, left: box(Math.min, (p) => p[0]), right: box(Math.max, (p) => p[0]),
        top: box(Math.min, (p) => p[1]), bottom: box(Math.max, (p) => p[1]) })
    },
    createLinearGradient(...line) { return new Gradient(line) },
    beginPath() { path = [] }, moveTo(x, y) { path.push([x, y]) }, lineTo(x, y) { path.push([x, y]) },
    stroke() {
      const stroke = { points: path, color: this.strokeStyle, width: this.lineWidth, cap: this.lineCap }
      if (groups.length) groups[groups.length - 1].push(stroke)
      log.push(['stroke', ...path.flat().map(Math.round), this.strokeStyle])
    },
    arc() {}, fill() {}, clip() {}, roundRect() {}, strokeRect() {},
  }
  return { pen: { ctx, family: 'sans' }, log, texts, images, marks, get band() { return band } }
}

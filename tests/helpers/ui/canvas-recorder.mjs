// A recording canvas for the artwork layout tests (show and Recap).

/** A canvas that records ink boxes. Glyphs are 0.6em wide, wider than Satoshi sets them. */
export function recorder() {
  const log = []
  const texts = []
  const images = []
  let band = null
  const ctx = {
    font: '10px x', letterSpacing: '0px', textAlign: 'left', fillStyle: '#000',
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
    drawImage(image, x, y, w, h) { images.push({ image, left: x, top: y, right: x + w, bottom: y + h, w, h }); log.push(['image', x, y, w, h]) },
    fillRect(x, y, w, h) { if (x === 0 && y > 0) band = y; log.push(['rect', Math.round(x), Math.round(y), Math.round(w), Math.round(h), this.fillStyle]) },
    save() {}, restore() {}, beginPath() {}, arc() {}, fill() {}, roundRect() {}, strokeRect() {},
  }
  return { pen: { ctx, family: 'sans' }, log, texts, images, get band() { return band } }
}

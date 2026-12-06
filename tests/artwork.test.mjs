// Show artwork (MAINT-08.2): what the renderer is given, where it puts every string, and what the Download
// control does with the result. Layout runs against a recording canvas with deliberately wide metrics, so a
// layout that holds here has room to spare with Satoshi. All data is synthetic.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { act, createElement } from 'react'
import { stubResolution, transpileTsx } from './helpers/tsx-loader.mjs'
import { installDom } from './helpers/jsdom-env.mjs'
import './helpers/load-app-typescript.mjs'
import { FLYERS, SHOWS } from './helpers/artwork-fixtures.mjs'

const root = new URL('../', import.meta.url)
const stubs = {
  '@/components/ui/toast': 'export const useToast = () => ({ showToast: (toast) => globalThis.artworkTest.toasts.push(toast) })',
  '@/lib/artwork/create': 'export const createArtwork = (...args) => globalThis.artworkTest.create(...args)',
}
registerHooks({
  resolve: (specifier, context, next) => stubResolution(stubs, specifier) ?? next(
    specifier === '@/components/ui/button' || specifier === '@/components/ui/dropdown-menu'
      ? new URL(`${specifier.slice(2)}.tsx`, root).href : specifier, context),
  load: (url, context, next) => (url.startsWith(new URL('components/', root).href) && url.endsWith('.tsx')
    ? transpileTsx(url, { es2022: true }) : next(url, context)),
})

const load = (path) => import(new URL(path, root).href)
const { artworkInput, artworkFileName } = await load('lib/artwork/input.ts')
const { ARTWORK_FORMATS, DEFAULT_ARTWORK_FORMAT } = await load('lib/artwork/formats.ts')
const { renderArtwork } = await load('lib/artwork/render.ts')
const { NEUTRAL_PALETTE, paletteFromPixels } = await load('lib/artwork/print.ts')
const { COLORWAYS, colorwayFor } = await load('lib/artwork/billing.ts')

/** A canvas that records ink boxes. Glyphs are 0.6em wide, wider than Satoshi sets them. */
function recorder() {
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
    drawImage(image, x, y, w, h) { images.push({ left: x, top: y, right: x + w, bottom: y + h, w, h }); log.push(['image', x, y, w, h]) },
    fillRect(x, y, w, h) { if (x === 0 && y > 0) band = y; log.push(['rect', Math.round(x), Math.round(y), Math.round(w), Math.round(h), this.fillStyle]) },
    save() {}, restore() {}, beginPath() {}, arc() {}, fill() {},
  }
  return { pen: { ctx, family: 'sans' }, log, texts, images, get band() { return band } }
}

const flyerFor = (show) => {
  const size = FLYERS[show.poster_url?.replace('synthetic:', '')]
  return size ? { image: {}, width: size[0], height: size[1], palette: NEUTRAL_PALETTE } : null
}

function draw(show, formatId, flyer = flyerFor(show)) {
  const surface = recorder()
  const layout = renderArtwork(surface.pen, artworkInput(show), formatId, flyer)
  return { ...surface, band: surface.band, layout, words: surface.texts.map((item) => item.text) }
}

const byId = (id) => SHOWS.find((show) => show.id === id)
const squash = (text) => text.toUpperCase().replace(/[\s·]+/g, '')
const overlaps = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5

test('the renderer input is an allow-list: no attendance, ticket, note or member data can reach a layout', () => {
  const secret = 'PRIVATE-SENTINEL'
  const input = artworkInput({
    ...byId('typical'), notes: secret, ticket_url: `https://example.com/${secret}`, ticket_provider: secret, google_photos_url: secret,
    myStatus: secret, myTicket: { status: secret, providerOverride: secret, accessMethod: secret },
    rsvps: { going: [{ userId: null, displayName: secret }], maybe: [], not_going: [] }, expenses: [{ amount: secret }],
    series: { id: 's', name: secret, description: secret },
  })
  assert.deepEqual(Object.keys(input).sort(), ['city', 'date', 'flyerUrl', 'headliners', 'local', 'seed', 'support', 'time', 'title', 'venue'])
  assert.doesNotMatch(JSON.stringify(input), new RegExp(secret))
  assert.deepEqual(input.support, ['Marlow Vance', 'Pallas'])
  assert.deepEqual(input.date, { weekday: 'Fri', month: 'Dec', day: '18', year: '2026' }, 'the show-local date, with its year')
  assert.equal(input.time, '9:00 PM')
})

test('the input tidies optional and repeated data', () => {
  const act = (artist, position) => ({ artist, position })
  const input = artworkInput({
    id: 'x', title: '  Spaced   Out ', date_time: 'not a date', time_local: '20:00', venue: 'Hall', city: null, poster_url: '',
    show_artists: [act('  ', 'Headliner'), act('Twice', 'Support'), act('Twice', 'Headliner'), act('twice', 'Local')],
  })
  assert.equal(input.title, 'Spaced Out')
  assert.deepEqual([input.date, input.time, input.city, input.flyerUrl], [null, '', '', null])
  assert.deepEqual([input.headliners, input.support, input.local], [['Twice'], [], []], 'billed once, at the highest position')
})

test('three formats, portrait first and by default', () => {
  assert.deepEqual(ARTWORK_FORMATS.map((f) => [f.id, f.width, f.height]), [['portrait', 1080, 1350], ['square', 1080, 1080], ['story', 1080, 1920]])
  assert.equal(DEFAULT_ARTWORK_FORMAT, 'portrait')
})

test('every fixture, format and layout: no overlapping text, safe bounds, whole flyer, every headliner, counted omissions', () => {
  let renders = 0
  for (const show of SHOWS) {
    for (const format of ARTWORK_FORMATS) {
      for (const flyer of new Set([flyerFor(show), null])) {
        const result = draw(show, format.id, flyer)
        const input = artworkInput(show)
        const at = `${show.id}/${format.id}/${result.layout}`
        renders++
        assert.equal(result.layout, flyer ? 'print' : 'billing', at)
        assert.equal(result.images.length, flyer ? 1 : 0, `${at}: no placeholder image without a flyer`)

        const safe = { left: 0, right: format.width, top: format.safeTop - 1, bottom: format.height - format.safeBottom + 1 }
        const inside = (box) => box.left >= safe.left && box.right <= safe.right && box.top >= safe.top && box.bottom <= safe.bottom
        result.texts.forEach((a, i) => {
          assert.ok(inside(a), `${at}: "${a.text}" leaves the safe area (${Math.round(a.top)}-${Math.round(a.bottom)})`)
          for (const b of result.texts.slice(i + 1)) assert.ok(!overlaps(a, b), `${at}: "${a.text}" overlaps "${b.text}"`)
          for (const image of result.images) assert.ok(!overlaps(a, image), `${at}: "${a.text}" covers the flyer`)
          if (result.band !== null && !flyer) assert.ok(a.bottom <= result.band || a.top >= result.band, `${at}: "${a.text}" straddles the band`)
          assert.doesNotMatch(a.text.trim(), /^[/,•]|[/•]$|\s,$/, `${at}: stray separator in "${a.text}"`)
          assert.doesNotMatch(a.text, /undefined|null|Invalid|NaN|Upcoming|Past Event/, at)
        })
        for (const image of result.images) {
          assert.ok(inside(image), `${at}: the flyer leaves the safe area`)
          assert.ok(Math.abs(image.w / image.h / (flyer.width / flyer.height) - 1) < 0.01, `${at}: the flyer keeps its ratio`)
          assert.ok(image.w <= flyer.width * 2.4, `${at}: a small flyer is not blown up further`)
        }

        const drawn = squash(result.words.join(''))
        for (const name of input.headliners) assert.ok(drawn.includes(squash(name)), `${at}: headliner ${name} is missing`)
        const left = [...input.support, ...input.local].filter((name) => !drawn.includes(squash(name))).length
        const claimed = result.words.reduce((sum, text) => sum + Number(/^\+(\d+) /.exec(text)?.[1] ?? 0), 0)
        assert.equal(claimed, left, `${at}: ${left} left out but ${claimed} announced`)
        assert.ok(result.words.some((text) => text.includes(input.date.year)), `${at}: the year is printed`)
        assert.deepEqual(result.words.filter((text) => text.endsWith('…')), [], `${at}: nothing is ellipsized`)
      }
    }
  }
  assert.ok(renders > 60, 'the sweep ran')
})

test('headliner, support and local support stay distinct', () => {
  for (const [flyer, name] of [[undefined, (text) => text], [null, (text) => text.toUpperCase()]]) {
    const { texts } = draw(byId('triple'), 'portrait', flyer)
    const item = (text) => texts.find((entry) => entry.text === text)
    assert.ok(item(name('VELA')).size > item('Brass Weather').size, 'headliners are set larger than support')
    assert.ok(item('Brass Weather').size >= item('DJ Halcyon').size)
    assert.ok(item('Local support'), 'local acts are labelled')
  }
})

test('titles and artist names are not repeated', () => {
  const count = (result, needle) => result.words.filter((text) => squash(text).includes(squash(needle))).length
  for (const flyer of [undefined, null]) assert.equal(count(draw(byId('short'), 'portrait', flyer), 'KOI'), 1)
  assert.equal(count(draw(byId('typical'), 'portrait'), 'Night Orchard'), 1, 'Print: the title already names the headliner')
  const billing = draw(byId('typical'), 'portrait', null)
  assert.ok(billing.words.includes('Afterbloom Tour') && billing.words.includes('NIGHT'), 'Billing: only the tour name sits above the headliner')
  assert.equal(count(billing, 'Night'), 1)
  // A name inside a longer word is not a mention.
  const koinonia = { ...byId('short'), title: 'Koinonia Social' }
  assert.ok(draw(koinonia, 'portrait').words.includes('KOI'), 'Print still lists the headliner')
})

test('a very long title is the one thing that may be shortened, and says so', () => {
  const show = { ...byId('short'), title: 'Endless '.repeat(90), show_artists: [{ artist: 'KOI', position: 'Headliner' }] }
  for (const flyer of [undefined, null]) {
    const { words, texts } = draw(show, 'square', flyer)
    assert.ok(words.some((text) => squash(text).includes('KOI')))
    assert.ok(texts.every((item, i) => texts.slice(i + 1).every((other) => !overlaps(item, other))))
  }
})

test('the same show always renders the same way', () => {
  for (const format of ARTWORK_FORMATS) {
    for (const flyer of [undefined, null]) {
      assert.deepEqual(draw(byId('festival'), format.id, flyer).log, draw(byId('festival'), format.id, flyer).log)
    }
  }
  assert.equal(colorwayFor('show-123'), colorwayFor('show-123'))
  assert.equal(new Set(Array.from({ length: 200 }, (_, i) => colorwayFor(`show-${i}`))).size, COLORWAYS.length)
})

function luminance([r, g, b]) {
  const [x, y, z] = [r, g, b].map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
  return 0.2126 * x + 0.7152 * y + 0.0722 * z
}
const contrast = (a, b) => {
  const [high, low] = [luminance(a), luminance(b)].sort((p, q) => q - p)
  return (high + 0.05) / (low + 0.05)
}
const hex = (value) => [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16))
function hslRgb(css) {
  const [h, s, l] = /hsl\((\d+) (\d+)% (\d+)%\)/.exec(css).slice(1).map(Number)
  const a = (s / 100) * Math.min(l / 100, 1 - l / 100)
  const f = (n) => 255 * (l / 100 - a * Math.max(-1, Math.min(((n + h / 30) % 12) - 3, 9 - ((n + h / 30) % 12), 1)))
  return [f(0), f(8), f(4)]
}

test('text stays readable on any sampled ground and on every colorway', () => {
  const pixels = (rgba) => Array.from({ length: 64 }, () => rgba).flat()
  for (let hue = 0; hue < 360; hue += 5) {
    for (const saturation of [30, 70, 100]) {
      const { ground, tint } = paletteFromPixels(pixels([...hslRgb(`hsl(${hue} ${saturation}% 50%)`), 255]))
      const base = hslRgb(ground)
      assert.ok(contrast(hslRgb(tint), base) >= 4.5, `tint on ${ground}`)
      // The faintest ink on a flyer ground is the 60% white of the brand mark.
      assert.ok(contrast(base.map((channel) => channel * 0.4 + 255 * 0.6), base) >= 4.5, `faint text on ${ground}`)
    }
  }
  for (const way of COLORWAYS) {
    for (const [ink, ground] of [[way.hi, way.ground], [way.lo, way.ground], [way.on, way.hi]]) {
      assert.ok(contrast(hex(ink), hex(ground)) >= 4.5, `${ink} on ${ground}`)
    }
  }
})

test('colour extraction is deterministic and falls back to neutral', () => {
  const red = Array.from({ length: 16 }, () => [220, 30, 40, 255]).flat()
  assert.deepEqual(paletteFromPixels(red), paletteFromPixels(red))
  assert.notDeepEqual(paletteFromPixels(red), NEUTRAL_PALETTE)
  for (const pixels of [[], [128, 128, 128, 255, 0, 0, 0, 255, 255, 255, 255, 255], [220, 30, 40, 0]]) {
    assert.equal(paletteFromPixels(pixels), NEUTRAL_PALETTE)
  }
})

test('file names keep any script and never collapse to dashes', () => {
  assert.equal(artworkFileName('Night Orchard: Afterbloom Tour!', 'story'), 'Night-Orchard-Afterbloom-Tour-story.png')
  assert.equal(artworkFileName('東京シンドローム', 'portrait'), '東京シンドローム-portrait.png')
  assert.equal(artworkFileName('?!/\\..', 'square'), 'show-square.png')
  assert.ok(artworkFileName('a'.repeat(300), 'square').length < 100)
})

test('a flyer that is missing, corrupt, slow or tiny is not used', async (t) => {
  const { loadFlyer, createArtwork } = await load('lib/artwork/create.ts')
  const { restore } = installDom()
  t.after(restore)
  let behaviour
  const sources = []
  window.Image = class {
    set src(value) { sources.push(value) }
    decode() { return behaviour.fail ? Promise.reject(new Error('bad')) : behaviour.hang ? new Promise(() => {}) : Promise.resolve() }
    get naturalWidth() { return behaviour.width }
    get naturalHeight() { return behaviour.height }
  }
  const canvases = []
  const surface = recorder()
  t.mock.method(window.HTMLCanvasElement.prototype, 'getContext', function () {
    canvases.push(this)
    // The 32px sampling canvas cannot be read: the palette falls back.
    return this.width === 32 ? { drawImage() {}, getImageData() { throw new Error('tainted') } } : surface.pen.ctx
  })
  let encoded
  t.mock.method(window.HTMLCanvasElement.prototype, 'toBlob', function (done) { encoded = [this.width, this.height]; done(new Blob(['png'])) })

  behaviour = { fail: true }
  assert.equal(await loadFlyer('https://example.com/a.jpg'), null)
  assert.equal(sources[0], '/api/image-proxy?url=https%3A%2F%2Fexample.com%2Fa.jpg', 'loaded through the same-origin proxy')
  behaviour = { width: 40, height: 900 }
  assert.equal(await loadFlyer('https://example.com/a.jpg'), null)
  behaviour = { width: 800, height: 1200 }
  assert.equal((await loadFlyer('https://example.com/a.jpg')).palette, NEUTRAL_PALETTE)

  t.mock.timers.enable({ apis: ['setTimeout'] })
  behaviour = { hang: true }
  const slow = loadFlyer('https://example.com/a.jpg')
  t.mock.timers.tick(10_000)
  assert.equal(await slow, null)
  t.mock.timers.reset()

  behaviour = { fail: true }
  const failed = await createArtwork(artworkInput(byId('typical')), 'story')
  assert.deepEqual([failed.layout, failed.flyerFailed, encoded], ['billing', true, [1080, 1920]])
  assert.equal(canvases.at(-1).width, 0, 'the canvas is released')
  const none = await createArtwork(artworkInput(byId('noart')), 'portrait')
  assert.deepEqual([none.layout, none.flyerFailed, encoded], ['billing', false, [1080, 1350]])
})

test('Download: a keyboard-operable format menu, then a download, or the share sheet on a phone', async (t) => {
  const { dom, window, restore } = installDom({
    extraGlobals: { CustomEvent: null, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} }, navigator: null },
  })
  const nav = { userAgent: 'Desktop' }
  Object.defineProperty(globalThis, 'navigator', { value: nav, configurable: true })
  Object.defineProperty(globalThis, 'CustomEvent', { value: window.CustomEvent, configurable: true })
  Object.defineProperty(globalThis, 'requestAnimationFrame', { value: window.requestAnimationFrame.bind(window), configurable: true })
  Object.defineProperty(globalThis, 'cancelAnimationFrame', { value: window.cancelAnimationFrame.bind(window), configurable: true })
  const calls = []
  const state = { toasts: [], create: async (input, format) => { calls.push([input, format]); return { blob: new Blob(['png']), layout: 'billing', flyerFailed: false } } }
  globalThis.artworkTest = state
  const saved = []
  t.mock.method(window.HTMLAnchorElement.prototype, 'click', function () { saved.push(this.download) })
  const revoke = t.mock.method(URL, 'revokeObjectURL')
  const realTimeout = globalThis.setTimeout
  t.mock.method(globalThis, 'setTimeout', (run, delay, ...rest) => realTimeout(run, delay === 30_000 ? 0 : delay, ...rest))
  const { createRoot } = await import('react-dom/client')
  const { ShareShowImage } = await load('components/ShareShowImage.tsx')
  const reactRoot = createRoot(dom.window.document.getElementById('root'))
  t.after(async () => {
    await act(() => reactRoot.unmount())
    delete globalThis.artworkTest
    restore()
  })
  await act(() => reactRoot.render(createElement(ShareShowImage, { show: byId('typical') })))

  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 30)))
  const trigger = document.querySelector('button[aria-label="Download show image"]')
  const items = () => [...document.querySelectorAll('[role="menuitem"]')]
  const open = async () => {
    await act(async () => { trigger.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })) })
    await settle()
  }
  const choose = async (label) => {
    await open()
    await act(async () => { items().find((item) => item.textContent.startsWith(label)).dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    await settle()
  }

  await open()
  assert.deepEqual(items().map((item) => item.textContent), ['Portrait1080 × 1350', 'Square1080 × 1080', 'Story1080 × 1920'])
  assert.doesNotMatch(document.body.textContent, /Print|Billing/, 'the layout is not the member\'s choice')
  await act(async () => { document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
  await settle()

  await choose('Square')
  assert.equal(calls[0][1], 'square')
  assert.deepEqual(saved, ['Night-Orchard-Afterbloom-Tour-square.png'])
  assert.equal(state.toasts.at(-1).title, 'Image downloaded')

  // Phone: the share sheet takes the file; cancelling is silent; a refused share still downloads.
  const shared = []
  let failure = null
  Object.assign(nav, { userAgent: 'iPhone', canShare: () => true, share: async ({ files }) => { shared.push(files[0].name); if (failure) throw Object.assign(new Error(failure), { name: failure }) } })
  state.toasts.length = 0
  for (const [name, downloads] of [[null, 1], ['AbortError', 1], ['NotAllowedError', 2]]) {
    failure = name
    await choose('Story')
    assert.equal(saved.length, downloads, String(name))
  }
  assert.equal(shared.length, 3)
  assert.equal(revoke.mock.callCount(), saved.length, 'every object URL is released')
  assert.deepEqual(state.toasts.map((toast) => toast.type), ['success'])

  // Failure is announced; nothing is saved.
  t.mock.method(console, 'error', () => {})
  state.create = async () => { throw new Error('boom') }
  await choose('Portrait')
  assert.deepEqual([state.toasts.at(-1).title, state.toasts.at(-1).type, saved.length], ['Download failed', 'error', 2])
  assert.equal(trigger.getAttribute('aria-busy'), null)
})

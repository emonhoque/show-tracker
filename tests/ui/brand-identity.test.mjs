// The Tally brand identity (DEC-500, FC-052): the bundled files match their generator's manifest, every address the
// application names (page metadata, web manifests, browserconfig, service worker, email) is a real file of the declared
// size, every iOS startup image matches its media query, the maskable icon keeps the mark inside the safe zone, and the
// header mark's colours are the canonical ones. `node scripts/generate-brand-assets.mjs --check` re-renders every file
// and compares bytes; this test checks what was committed without rendering.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import test from 'node:test'
import sharp from 'sharp'
import '../helpers/app/load-app-typescript.mjs'

const root = new URL('../../', import.meta.url)
const read = (path) => readFileSync(new URL(path, root), 'utf8')
const bytes = (path) => readFileSync(new URL(path, root))
const publicFile = (url) => `public${url}`
const sha = (data) => createHash('sha256').update(data).digest('hex')
/** Width and height from a PNG's IHDR chunk. */
const pngSize = (data) => {
  assert.equal(data.subarray(1, 4).toString('latin1'), 'PNG')
  return [data.readUInt32BE(16), data.readUInt32BE(20)]
}

const tally = await import('../../lib/brand/tally.ts')
const assets = await import('../../lib/brand/assets.ts')
const { BRAND_ASSET_PATH, BRAND_ICONS, STARTUP_DEVICES, STARTUP_IMAGES, EMAIL_LOGO_URL } = assets
const versionDir = `public${BRAND_ASSET_PATH}/`
const manifest = JSON.parse(read(`${versionDir}manifest.json`))

test('the version folder holds exactly the generated files, unchanged, and the legacy addresses carry the new artwork', () => {
  const walk = (dir) => readdirSync(new URL(dir, root), { withFileTypes: true })
    .flatMap((entry) => entry.isDirectory() ? walk(`${dir}${entry.name}/`) : [`${dir}${entry.name}`.slice(versionDir.length)])
  assert.deepEqual(walk(versionDir).sort(), [...Object.keys(manifest.files), 'manifest.json'].sort())
  for (const [file, hash] of Object.entries(manifest.files)) assert.equal(sha(bytes(`${versionDir}${file}`)), hash, file)
  // DEC-500: the six icon addresses of 2.0.2 and /favicon.ico stay for installed apps and cached manifests.
  assert.deepEqual(Object.keys(manifest.legacy).sort(), ['assets/android-chrome-192x192.png', 'assets/android-chrome-512x512.png',
    'assets/apple-touch-icon.png', 'assets/favicon-16x16.png', 'assets/favicon-32x32.png', 'assets/favicon.ico', 'favicon.ico'])
  for (const [file, hash] of Object.entries(manifest.legacy)) assert.equal(sha(bytes(`public/${file}`)), hash, file)
  assert.equal(manifest.legacy['assets/android-chrome-512x512.png'], manifest.files['icon-maskable-512.png'], 'the old manifests used them as maskable too')
  assert.equal(manifest.legacy['favicon.ico'], manifest.files['favicon.ico'])
})

test('every icon the application names exists at its declared size', () => {
  const sizes = { favicon16: 16, favicon32: 32, favicon48: 48, appleTouch: 180, any192: 192, any512: 512, maskable192: 192, maskable512: 512, tile150: 150 }
  for (const [key, size] of Object.entries(sizes)) assert.deepEqual(pngSize(bytes(publicFile(BRAND_ICONS[key]))), [size, size], key)
  assert.match(read(publicFile(BRAND_ICONS.faviconSvg)), /^<svg [^>]*viewBox="0 0 16 16"/)
  const ico = bytes(publicFile(BRAND_ICONS.faviconIco))
  assert.deepEqual([ico.readUInt16LE(2), ico.readUInt16LE(4)], [1, 3], 'an icon file with three images')
  assert.deepEqual([0, 1, 2].map((i) => ico[6 + i * 16]), [16, 32, 48])

  const layout = read('app/layout.tsx')
  for (const key of ['faviconSvg', 'favicon32', 'favicon16', 'faviconIco', 'appleTouch']) assert.match(layout, new RegExp(`BRAND_ICONS\\.${key}\\b`), key)
  assert.match(layout, /startupImage: STARTUP_IMAGES\.map/)
  assert.match(layout, /'msapplication-TileColor': TALLY_TILE/)
  // D-8: the browser and status-bar colour is unchanged.
  assert.equal(layout.match(/color: '#1f2937'/g)?.length, 2)

  const browserconfig = read('public/browserconfig.xml')
  assert.match(browserconfig, new RegExp(`<square150x150logo src="${BRAND_ICONS.tile150}"/>`))
  assert.match(browserconfig, /<TileColor>#0B0B26<\/TileColor>/)

  const sw = read('public/sw.js')
  const precached = [...sw.match(/const ICONS = \[([^\]]*)\]/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1])
  for (const url of precached) assert.ok(existsSync(new URL(publicFile(url), root)), url)
  assert.doesNotMatch(sw, /splash/, 'startup images are never precached')
})

test('both web manifests: separate any and maskable icons that exist, the dark splash ground, the theme colour unchanged', () => {
  for (const file of ['public/assets/site.webmanifest', 'public/assets/demo.webmanifest']) {
    const webManifest = JSON.parse(read(file))
    assert.deepEqual(webManifest.icons.map((icon) => [icon.src, icon.sizes, icon.purpose]), [
      [BRAND_ICONS.any192, '192x192', 'any'], [BRAND_ICONS.any512, '512x512', 'any'],
      [BRAND_ICONS.maskable192, '192x192', 'maskable'], [BRAND_ICONS.maskable512, '512x512', 'maskable'],
    ], file)
    for (const icon of webManifest.icons) assert.deepEqual(pngSize(bytes(publicFile(icon.src))).join('x'), icon.sizes, icon.src)
    assert.equal(webManifest.background_color, tally.TALLY_TILE, `${file}: D-5`)
    assert.equal(webManifest.theme_color, '#1f2937', `${file}: D-8`)
  }
})

test('every startup image entry names a file of exactly its screen size, in a media query that matches only that screen', () => {
  assert.equal(STARTUP_IMAGES.length, STARTUP_DEVICES.length * 2 * 2, 'each device in both orientations and both appearances')
  assert.equal(new Set(STARTUP_IMAGES.map((image) => image.media)).size, STARTUP_IMAGES.length, 'no two entries share a query')
  const files = new Set()
  for (const image of STARTUP_IMAGES) {
    const { device, orientation, appearance } = image
    const [pw, ph] = device.points.map((pt) => pt * device.pixelRatio)
    const expected = orientation === 'portrait' ? [pw, ph] : [ph, pw]
    assert.deepEqual([image.width, image.height], expected, image.url)
    assert.deepEqual(pngSize(bytes(publicFile(image.url))), expected, `${image.url}: the full screen in device pixels`)
    assert.equal(image.url, `${BRAND_ASSET_PATH}/splash/apple-splash-${appearance}-${expected[0]}x${expected[1]}.png`)
    assert.equal(image.media, `(prefers-color-scheme: ${appearance}) and (device-width: ${device.points[0]}px) and (device-height: `
      + `${device.points[1]}px) and (-webkit-device-pixel-ratio: ${device.pixelRatio}) and (orientation: ${orientation})`)
    assert.ok(device.points[0] < device.points[1], 'device width and height are the portrait values')
    files.add(image.url)
  }
  const onDisk = readdirSync(new URL(`${versionDir}splash/`, root)).map((name) => `${BRAND_ASSET_PATH}/splash/${name}`)
  assert.deepEqual(onDisk.sort(), [...files].sort(), 'no startup image without an entry')
})

test('the startup images are plain grounds with the mark at its size, the maskable icon keeps the mark in the safe zone', async () => {
  const pixels = async (url) => sharp(bytes(publicFile(url))).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const hex = (data, i) => `#${[0, 1, 2].map((c) => data[i + c].toString(16).padStart(2, '0')).join('').toUpperCase()}`
  for (const appearance of ['light', 'dark']) {
    const image = STARTUP_IMAGES.find((entry) => entry.appearance === appearance && entry.device.points[0] === 402 && entry.orientation === 'portrait')
    const { data, info } = await pixels(image.url)
    assert.equal(hex(data, 0), assets.STARTUP_BACKGROUND[appearance], `${appearance}: the ground`)
    const ground = [data[0], data[1], data[2]]
    let left = info.width, right = 0, top = info.height, bottom = 0
    for (let y = 0; y < info.height; y += 1) for (let x = 0; x < info.width; x += 1) {
      const i = (y * info.width + x) * 4
      if (data[i] === ground[0] && data[i + 1] === ground[1] && data[i + 2] === ground[2]) continue
      left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y)
    }
    const ink = 71.5 * 1.2 * image.device.pixelRatio // 120 pt box, ink 71.5 of 100 units
    assert.ok(Math.abs(bottom - top + 1 - ink) <= 2, `${appearance}: the mark is ${assets.STARTUP_MARK_POINTS} pt`)
    assert.ok(Math.abs((left + right) / 2 - info.width / 2) <= 1.5 && Math.abs((top + bottom) / 2 - info.height / 2) <= 1.5, `${appearance}: centred by its ink`)
  }

  const { data, info } = await pixels(BRAND_ICONS.maskable512)
  let farthest = 0
  for (let y = 0; y < info.height; y += 1) for (let x = 0; x < info.width; x += 1) {
    const i = (y * info.width + x) * 4
    if (Math.abs(data[i] - 0x0b) + Math.abs(data[i + 1] - 0x0b) + Math.abs(data[i + 2] - 0x26) < 24) continue
    farthest = Math.max(farthest, Math.hypot(x + 0.5 - 256, y + 0.5 - 256))
  }
  assert.ok(farthest / 512 < 0.4, `the mark reaches ${(farthest / 512).toFixed(3)} of the size from the centre; the safe circle is 0.4`)
  assert.equal(data[3], 255, 'maskable icons are full bleed')
  const any = await pixels(BRAND_ICONS.any512)
  assert.equal(any.data[3], 0, 'the rounded any icon has transparent corners (D-3)')
  assert.equal((await sharp(bytes(publicFile(BRAND_ICONS.appleTouch))).metadata()).hasAlpha, false, 'the apple-touch-icon is opaque')
})

test('the email logo is a bundled file at its permanent production address', () => {
  const url = new URL(EMAIL_LOGO_URL)
  assert.equal(url.origin, 'https://edmadoptionclinic.org')
  assert.match(url.pathname, /^\/assets\/brand\/v\d+\//, 'a versioned folder, so sent emails never see a changed image')
  assert.deepEqual(pngSize(bytes(publicFile(url.pathname))), [56, 56])
  assert.match(read('lib/email/layout.ts'), /<img src="\$\{EMAIL_LOGO_URL\}" width="28" height="28" alt=""/)
})

test('the header, sign-in and legal brand uses the decorative mark in the canonical colours for each appearance', () => {
  const css = read('components/brand-mark.css').replace(/\/\*[\s\S]*?\*\//g, '')
  const block = (selector) => css.slice(css.indexOf(`${selector} {`)).split('}')[0]
  const colours = (text) => Object.fromEntries([...text.matchAll(/--tally-(\w+): (#[0-9A-F]{6});/g)].map((m) => [m[1], m[2]]))
  assert.deepEqual(colours(block('.brand-mark')), tally.TALLY_LIGHT_GROUND)
  assert.deepEqual(colours(block('html[data-appearance="dark"] .brand-mark')), tally.TALLY_DARK_GROUND)
  assert.deepEqual(colours(block('  html[data-appearance="system"] .brand-mark')), tally.TALLY_DARK_GROUND)
  assert.match(css, /@media \(prefers-color-scheme: dark\) \{\s*html\[data-appearance="system"\] \.brand-mark/)

  const mark = read('components/BrandMark.tsx')
  assert.match(mark, /aria-hidden="true" focusable="false" viewBox="0 0 100 100"/)
  assert.match(mark, /TALLY_STROKES\.map/)
  assert.match(read('components/AppNavigation.tsx'), /<BrandMark className="size-\[1\.625rem\] lg:size-7" \/>\s*Show Tracker\s*<\/Link>/)
  assert.match(read('app/auth/layout.tsx'), /<p className="flex flex-col items-center gap-1\.5 text-\[1\.0625rem\] font-extrabold tracking-\[-0\.035em\]"><BrandMark className="size-12" \/>Show Tracker<\/p>/)
  assert.match(read('app/(legal)/layout.tsx'), /<BrandMark className="size-6" \/>Show Tracker<\/p>/)
})

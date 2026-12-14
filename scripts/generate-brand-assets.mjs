// Generates the bundled Tally brand assets (DEC-500, FC-052) from the one drawing, lib/brand/tally.ts, and the startup
// image table, lib/brand/assets.ts.
//
//   node scripts/generate-brand-assets.mjs           write public/assets/brand/<version>/, its manifest, and the legacy
//                                                    copies below
//   node scripts/generate-brand-assets.mjs --check   write nothing; fail unless every file on disk is exactly what this
//                                                    script produces and nothing else is in the version folder
//
// Output, all rendered with sharp (librsvg), so it depends only on the drawing and the versions in the manifest:
//   favicons       favicon.svg (the 16 px drawing), 16 and 32 px pixel-fitted PNGs, 48 px rounded tile, and an ICO of
//                  all three
//   app icons      rounded "any" icons 192 and 512 (desktop installs show them unmasked), full-bleed maskable 192 and 512,
//                  the opaque 180 px apple-touch-icon, the 150 px Windows tile
//   email          the 56 px rounded tile shown at 28 px in every email's top bar
//   splash/        the iOS and iPadOS startup images, light and dark, portrait and landscape
//   legacy copies  the six icon addresses of version 2.0.2 and earlier (public/assets/android-chrome-*, apple-touch-icon,
//                  favicon-16x16, favicon-32x32, favicon.ico) and /favicon.ico, now holding the new artwork. They stay for
//                  at least one release after 2.0.3 for installed apps and cached manifests that still name them (DEC-500).
//                  The old manifests used the android-chrome images as maskable too, so those get the maskable drawing.

import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import '../tests/helpers/app/load-app-typescript.mjs'

const { tallyIconSvg, tallySmallSvg, TALLY_TILE } = await import('../lib/brand/tally.ts')
const { BRAND_ASSET_VERSION, STARTUP_IMAGES, startupImageSvg } = await import('../lib/brand/assets.ts')

const CHECK = process.argv.includes('--check')
const publicDir = fileURLToPath(new URL('../public', import.meta.url))
const versionDir = join(publicDir, 'assets', 'brand', BRAND_ASSET_VERSION)
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')

/** Rasterizes an SVG drawn at its output size: nothing is resampled. */
const png = (svg, { flatten } = {}) => {
  let image = sharp(Buffer.from(svg), { density: 72 })
  if (flatten) image = image.flatten({ background: flatten })
  return image.png({ compressionLevel: 9, adaptiveFiltering: true }).toBuffer()
}

/** A multi-resolution ICO with PNG-compressed entries (every current browser, Windows Vista onwards). */
function ico(entries) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(entries.length, 4)
  let offset = 6 + 16 * entries.length
  const directory = entries.map(({ size, data }) => {
    const entry = Buffer.alloc(16)
    entry.writeUInt8(size, 0); entry.writeUInt8(size, 1)
    entry.writeUInt16LE(1, 4); entry.writeUInt16LE(32, 6); entry.writeUInt32LE(data.length, 8); entry.writeUInt32LE(offset, 12)
    offset += data.length
    return entry
  })
  return Buffer.concat([header, ...directory, ...entries.map((e) => e.data)])
}

async function render() {
  const files = new Map()
  const put = (path, bytes) => files.set(path, bytes)
  const v = `assets/brand/${BRAND_ASSET_VERSION}`

  const favicon16 = await png(tallySmallSvg(16))
  const favicon32 = await png(tallySmallSvg(32))
  const favicon48 = await png(tallyIconSvg('rounded', 48))
  const favicon = ico([{ size: 16, data: favicon16 }, { size: 32, data: favicon32 }, { size: 48, data: favicon48 }])
  const apple = await png(tallyIconSvg('square', 180), { flatten: TALLY_TILE })
  const maskable = { 192: await png(tallyIconSvg('maskable', 192)), 512: await png(tallyIconSvg('maskable', 512)) }

  put(`${v}/favicon.svg`, Buffer.from(`${tallySmallSvg(16)}\n`))
  put(`${v}/favicon-16x16.png`, favicon16)
  put(`${v}/favicon-32x32.png`, favicon32)
  put(`${v}/favicon-48x48.png`, favicon48)
  put(`${v}/favicon.ico`, favicon)
  put(`${v}/apple-touch-icon.png`, apple)
  put(`${v}/icon-192.png`, await png(tallyIconSvg('rounded', 192)))
  put(`${v}/icon-512.png`, await png(tallyIconSvg('rounded', 512)))
  put(`${v}/icon-maskable-192.png`, maskable[192])
  put(`${v}/icon-maskable-512.png`, maskable[512])
  put(`${v}/mstile-150x150.png`, await png(tallyIconSvg('square', 150)))
  put(`${v}/email-logo-56.png`, await png(tallyIconSvg('rounded', 56)))
  for (const image of STARTUP_IMAGES) {
    put(image.url.slice(1), await sharp(Buffer.from(startupImageSvg(image))).png({ compressionLevel: 9 }).toBuffer())
  }

  const versioned = [...files.keys()]
  put('assets/android-chrome-192x192.png', maskable[192])
  put('assets/android-chrome-512x512.png', maskable[512])
  put('assets/apple-touch-icon.png', apple)
  put('assets/favicon-16x16.png', favicon16)
  put('assets/favicon-32x32.png', favicon32)
  put('assets/favicon.ico', favicon)
  put('favicon.ico', favicon)

  const { versions } = sharp
  const manifest = {
    version: BRAND_ASSET_VERSION,
    generator: 'scripts/generate-brand-assets.mjs',
    renderer: { sharp: versions.sharp, librsvg: versions.rsvg },
    files: Object.fromEntries(versioned.filter((p) => !p.endsWith('manifest.json')).map((p) => [relative(v, p).replaceAll('\\', '/'), sha(files.get(p))])),
    legacy: Object.fromEntries([...files.keys()].filter((p) => !versioned.includes(p)).map((p) => [p, sha(files.get(p))])),
  }
  put(`${v}/manifest.json`, Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`))
  return files
}

async function listFiles(dir) {
  const out = []
  for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...await listFiles(path))
    else out.push(path)
  }
  return out
}

const files = await render()
if (CHECK) {
  const problems = []
  for (const [path, bytes] of files) {
    const onDisk = await readFile(join(publicDir, path)).catch(() => null)
    if (!onDisk) problems.push(`missing: public/${path}`)
    else if (!onDisk.equals(bytes)) problems.push(`differs from the generator: public/${path}`)
  }
  for (const path of await listFiles(versionDir)) {
    const rel = relative(publicDir, path).replaceAll('\\', '/')
    if (!files.has(rel)) problems.push(`not produced by the generator: public/${rel}`)
  }
  if (problems.length) {
    console.error(`Brand assets are not current (${problems.length}):\n  ${problems.join('\n  ')}\nRun: node scripts/generate-brand-assets.mjs`)
    process.exit(1)
  }
  console.log(`Brand assets are current: ${files.size} files (${BRAND_ASSET_VERSION}).`)
} else {
  for (const [path, bytes] of files) {
    const target = join(publicDir, path)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, bytes)
  }
  console.log(`Wrote ${files.size} brand files (${BRAND_ASSET_VERSION}).`)
}

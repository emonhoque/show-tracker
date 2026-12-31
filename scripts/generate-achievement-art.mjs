// Generates the bundled medal images (MAINT-12), lossless WebP, from the one deterministic drawing, lib/achievements/medal-svg.ts.
//
//   node scripts/generate-achievement-art.mjs           write public/achievements/medals/<version>/ and its manifest
//   node scripts/generate-achievement-art.mjs --check   write nothing; fail unless the files on disk are exactly what
//                                                       this script produces and every check below passes
//
// Checks (both modes):
//   completeness     for every asset (each active key earned and locked, both secret frames) exactly the files the
//                    application can request plus the 512 px export image (lib/achievements/medal-assets.ts
//                    medalFiles), and nothing else in the version folder
//   variants         an asset's standard and detailed drawings differ only if it has its own standard files
//   format           WebP, square at its resolution, RGBA, transparent corners and an opaque face
//   file size        each file within its resolution's budget
//   visual quality   the centre is drawn (not blank); each smaller resolution matches the 512 px raster scaled down;
//                    locked artwork carries no colour
//   reproducibility  writing: two renders of every asset are byte-identical. --check draws each once: equal to the file on disk
//
// The output depends only on the drawing and on the sharp and librsvg versions recorded in the manifest.

import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, rm, rmdir, writeFile } from 'node:fs/promises'
import { availableParallelism } from 'node:os'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import '../tests/helpers/app/load-app-typescript.mjs'

const { medalSvg } = await import('../lib/achievements/medal-svg.ts')
const { MEDAL_ART_VERSION, MEDAL_ASSETS, MEDAL_DETAILS, MEDAL_RESOLUTIONS, medalFiles, medalVariant } = await import('../lib/achievements/medal-assets.ts')

const CHECK = process.argv.includes('--check')
const root = fileURLToPath(new URL('../public', import.meta.url))
const versionDir = join(root, 'achievements', 'medals', MEDAL_ART_VERSION)
const manifestPath = join(versionDir, 'manifest.json')
/** Upper bounds per file, in bytes. A medal is flat artwork; anything larger means the drawing or encoder changed. */
const BUDGET = { 64: 12_000, 128: 32_000, 256: 90_000, 512: 260_000 }
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')

/** Rasterizes the drawing at `resolution` pixels: the SVG is sized directly, so nothing is resampled. */
async function render(spec, detail, resolution) {
  const svg = medalSvg({ ...spec, detail, idPrefix: 'm' })
  if (!svg) throw new Error(`No drawing for ${spec.name}`)
  const sized = svg.replace('width="120" height="120"', `width="${resolution}" height="${resolution}"`)
  return sharp(Buffer.from(sized), { density: 72 })
    // Lossless: every visible pixel is the drawing's own, in about 31% fewer bytes than the PNGs this replaced.
    .webp({ lossless: true, effort: 6 })
    .toBuffer()
}

const raw = async (png, size) => {
  const image = sharp(png)
  const resized = size ? image.resize(size, size, { kernel: 'lanczos3' }) : image
  return resized.ensureAlpha().raw().toBuffer({ resolveWithObject: true })
}

const failures = []
const fail = (message) => failures.push(message)

async function inspect(path, png, resolution, spec) {
  const meta = await sharp(png).metadata()
  if (meta.format !== 'webp' || meta.width !== resolution || meta.height !== resolution || meta.channels !== 4 || !meta.hasAlpha) {
    fail(`${path}: expected a ${resolution} px RGBA WebP, got ${meta.format} ${meta.width}x${meta.height} with ${meta.channels} channels`)
  }
  if (png.length > BUDGET[resolution]) fail(`${path}: ${png.length} bytes is over the ${BUDGET[resolution]} byte budget`)
  const { data, info } = await raw(png)
  const at = (x, y) => (y * info.width + x) * 4
  for (const [x, y] of [[0, 0], [info.width - 1, 0], [0, info.height - 1], [info.width - 1, info.height - 1]]) {
    if (data[at(x, y) + 3] !== 0) fail(`${path}: corner ${x},${y} is not transparent`)
  }
  const middle = at(Math.floor(info.width / 2), Math.floor(info.height * 0.3))
  if (data[middle + 3] < 120) fail(`${path}: the face is not opaque`)
  // The centre is drawn: the luminance across the central square varies (a symbol, numeral or "?" is present).
  const lum = []
  const from = Math.floor(info.width * 0.36), to = Math.ceil(info.width * 0.64)
  for (let y = from; y < to; y++) for (let x = from; x < to; x++) {
    const i = at(x, y)
    lum.push(0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2])
  }
  const mean = lum.reduce((a, b) => a + b, 0) / lum.length
  const spread = Math.sqrt(lum.reduce((a, b) => a + (b - mean) ** 2, 0) / lum.length)
  if (spread < (spec.state === 'locked' ? 6 : 10)) fail(`${path}: the centre looks blank (luminance spread ${spread.toFixed(1)})`)
  if (spec.state === 'locked') {
    let chroma = 0
    for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 0) chroma = Math.max(chroma, Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]))
    if (chroma > 3) fail(`${path}: locked artwork carries colour (chroma ${chroma})`)
  }
}

/** Mean absolute difference (0-255, premultiplied by alpha) between `png` and the 512 px raster scaled to its size. */
async function scaledDifference(png, large, resolution) {
  const [a, b] = await Promise.all([raw(png), raw(large, resolution)])
  let total = 0
  for (let i = 0; i < a.data.length; i += 4) {
    const wa = a.data[i + 3] / 255, wb = b.data[i + 3] / 255
    for (let c = 0; c < 3; c++) total += Math.abs(a.data[i + c] * wa - b.data[i + c] * wb)
    total += Math.abs(a.data[i + 3] - b.data[i + 3])
  }
  return total / (a.data.length)
}

const drawn = {}
let bytes = 0
const prefix = `/achievements/medals/${MEDAL_ART_VERSION}/`
/** Several medals at a time: encoding takes most of the run and uses one processor core each. */
const queue = [...MEDAL_ASSETS]
await Promise.all(Array.from({ length: Math.min(8, availableParallelism()) }, async () => {
  for (let spec = queue.shift(); spec; spec = queue.shift()) await medal(spec)
}))
const files = Object.fromEntries(Object.entries(drawn).sort(([a], [b]) => (a < b ? -1 : 1)))

async function medal(spec) {
  const wanted = medalFiles(spec.name).map((url) => url.replace(prefix, ''))
  const standardIsDetailed = medalSvg({ ...spec, detail: 'standard' }) === medalSvg({ ...spec, detail: 'detailed' })
  if (standardIsDetailed !== (medalVariant(spec.name, 'standard') === 'detailed')) fail(`${spec.name}: the standard files do not match its drawings`)
  for (const detail of MEDAL_DETAILS) {
    const resolutions = MEDAL_RESOLUTIONS.filter((r) => wanted.includes(`${r}/${detail}/${spec.name}.webp`))
    if (!resolutions.length) continue
    // The 512 px raster is the reference for the consistency check, written only if it is one of the files.
    const reference = await render(spec, detail, 512)
    for (const resolution of resolutions) {
      const png = resolution === 512 ? reference : await render(spec, detail, resolution)
      const path = `${resolution}/${detail}/${spec.name}.webp`
      if (!CHECK && !png.equals(await render(spec, detail, resolution))) fail(`${path}: two renders differ`)
      await inspect(path, png, resolution, spec)
      // Rasterizing at the target size is sharper than scaling down; a large difference means the resolutions drifted.
      if (resolution < 512) {
        const difference = await scaledDifference(png, reference, resolution)
        if (difference > 9) fail(`${path} differs from the 512 px raster by ${difference.toFixed(2)}`)
      }
      drawn[path] = { sha256: sha(png), bytes: png.length }
      bytes += png.length
      if (!CHECK) {
        await mkdir(join(versionDir, String(resolution), detail), { recursive: true })
        await writeFile(join(versionDir, path), png)
      }
    }
  }
  const missing = wanted.filter((path) => !(path in drawn))
  if (missing.length) fail(`${spec.name}: not generated: ${missing.join(', ')}`)
}

const versions = sharp.versions
const manifest = {
  version: MEDAL_ART_VERSION,
  source: 'lib/achievements/medal-svg.ts',
  renderer: { sharp: versions.sharp, librsvg: versions.rsvg, vips: versions.vips },
  resolutions: MEDAL_RESOLUTIONS,
  details: MEDAL_DETAILS,
  assets: MEDAL_ASSETS.length,
  count: Object.keys(files).length,
  bytes,
  files,
}

const listed = async (dir) => (await readdir(dir, { withFileTypes: true, recursive: true }))
  .filter((entry) => entry.isFile()).map((entry) => relative(versionDir, join(entry.parentPath, entry.name)).replaceAll('\\', '/'))

if (CHECK) {
  let onDisk = []
  try { onDisk = await listed(versionDir) } catch { fail(`${versionDir} does not exist: run the generator`) }
  const expected = new Set([...Object.keys(files), 'manifest.json'])
  for (const path of onDisk) if (!expected.has(path)) fail(`unexpected file ${path}`)
  for (const path of expected) if (!onDisk.includes(path)) fail(`missing ${path}`)
  for (const [path, { sha256 }] of Object.entries(files)) {
    if (!onDisk.includes(path)) continue
    if (sha(await readFile(join(versionDir, path))) !== sha256) fail(`${path} on disk is not what the drawing produces`)
  }
  try {
    const stored = JSON.parse(await readFile(manifestPath, 'utf8'))
    if (JSON.stringify(stored.renderer) !== JSON.stringify(manifest.renderer)) fail(`renderer changed: ${JSON.stringify(stored.renderer)} → ${JSON.stringify(manifest.renderer)}`)
    if (JSON.stringify(stored.files) !== JSON.stringify(manifest.files)) fail('manifest.json does not list the generated files')
  } catch (error) { if (error.code !== 'ENOENT') throw error }
} else {
  // Remove anything the current drawing no longer produces, then record what it did.
  for (const path of await listed(versionDir)) if (!(path in files) && path !== 'manifest.json') await rm(join(versionDir, path))
  for (const resolution of MEDAL_RESOLUTIONS) for (const detail of MEDAL_DETAILS) {
    const folder = join(versionDir, String(resolution), detail)
    if ((await readdir(folder).catch(() => null))?.length === 0) await rmdir(folder)
  }
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n')
}

const kb = (n) => `${(n / 1024).toFixed(1)} KB`
const per = Object.fromEntries(MEDAL_RESOLUTIONS.map((r) => {
  const sizes = Object.entries(files).filter(([path]) => path.startsWith(`${r}/`)).map(([, f]) => f.bytes)
  return [r, `${sizes.length} files, largest ${kb(Math.max(...sizes))}, total ${kb(sizes.reduce((a, b) => a + b, 0))}`]
}))
console.log(`${CHECK ? 'Checked' : 'Wrote'} ${manifest.count} medal images for ${MEDAL_ASSETS.length} assets, ${kb(bytes)} in all`)
for (const [r, line] of Object.entries(per)) console.log(`  ${r} px: ${line}`)
if (failures.length) {
  console.error(`\n${failures.length} check(s) failed:`)
  for (const message of failures.slice(0, 40)) console.error('  ' + message)
  process.exit(1)
}
console.log('All checks passed: complete, within budget, centres drawn, resolutions consistent, locked artwork colourless, reproducible.')

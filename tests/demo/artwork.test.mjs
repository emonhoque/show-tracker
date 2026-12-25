// Demo Mode (TD-01b) artwork: every image the synthetic dataset names exists in demo/art, has the shape the application
// trusts in demo builds, is a small WebP, and nothing in demo/art is left unused. A few shows keep no poster on purpose.
import assert from 'node:assert/strict'
import test from 'node:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import '../helpers/app/load-app-typescript.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const seed = await import('../../demo/seed.mjs')
const { DEMO_ARTWORK_PATH } = await import('../../lib/demo/presentation.ts')

const artDir = join(root, 'demo', 'art')
const files = (dir) => readdirSync(dir).flatMap((name) => statSync(join(dir, name)).isDirectory() ? files(join(dir, name)) : [join(dir, name)])
const referenced = [...new Set(seed.seedSql().match(/\/demo-art\/[a-z]+\/[a-z0-9-]+\.webp/g))]

test('every artwork path in the seed exists and is trusted by demo builds', () => {
  assert.ok(referenced.length >= 140, `only ${referenced.length} artwork references`)
  for (const path of referenced) {
    assert.match(path, DEMO_ARTWORK_PATH, path)
    const file = join(artDir, path.replace('/demo-art/', ''))
    assert.doesNotThrow(() => statSync(file), `missing ${path}`)
  }
})

test('demo/art holds only referenced WebP images, each small enough for the web', () => {
  const images = files(artDir).filter((f) => !f.endsWith('README.md'))
  const served = new Set(referenced.map((p) => p.replace('/demo-art/', '')))
  for (const file of images) {
    const name = relative(artDir, file).replaceAll('\\', '/')
    assert.ok(served.has(name), `unused artwork ${name}`)
    const bytes = readFileSync(file)
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF', name)
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP', name)
    assert.ok(bytes.length < 200 * 1024, `${name} is ${bytes.length} bytes`)
  }
})

test('every artist, release and merchandise item has artwork; most shows have a poster, a few on purpose do not', () => {
  const sql = seed.seedSql()
  for (const key of Object.keys(seed.ARTISTS)) assert.ok(sql.includes(seed.art.artist(key)), `artist ${key}`)
  for (const [artist, name] of seed.RELEASES) assert.ok(sql.includes(seed.art.cover(artist, name)), `release ${name}`)
  for (const item of seed.MERCH) assert.ok(sql.includes(seed.art.merch(item.at(-1))), `merch ${item[3]}`)
  const upcoming = seed.SHOWS.filter((s) => s[2] > 0)
  const without = seed.SHOWS.filter((s) => !s[6])
  assert.ok(without.length >= 3 && without.length <= 8, `${without.length} shows without a poster`)
  assert.ok(upcoming.some((s) => !s[6]), 'an upcoming show shows the poster fallback')
  assert.ok(upcoming.filter((s) => s[6]).length / upcoming.length >= 0.8, 'most upcoming shows have a poster')
})

test('the artwork never reaches a normal build', () => {
  const ignore = readFileSync(join(root, '.gitignore'), 'utf8')
  assert.match(ignore, /^\/public\/demo-art\/\r?$/m, 'public/demo-art is git-ignored')
  const prepare = readFileSync(join(root, 'demo', 'prepare.mjs'), 'utf8')
  assert.match(prepare, /SHOW_TRACKER_DEMO === '1'/)
  assert.match(prepare, /rmSync\(target/, 'a non-demo build removes a copy left by an earlier demo build')
  assert.doesNotMatch(DEMO_ARTWORK_PATH.source, /\.\.|\\\.\*/, 'no traversal or wildcard extension')
})

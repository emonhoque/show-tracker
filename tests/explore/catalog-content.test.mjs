// WS-L (FT-0329): the written catalog. Every picture a guide names exists, has alternative text and the size stated, and is small;
// every guide links to a page that exists; no guide shows an engineering word. Synthetic captures only (the Demo's fictional data).
import assert from 'node:assert/strict'
import { existsSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import sharp from 'sharp'
import '../helpers/app/load-app-typescript.mjs'

const { exploreCatalog } = await import('../../content/explore/catalog.ts')
const { catalogProblems, EXPLORE_DEMOS } = await import('../../lib/explore/catalog.ts')
const root = path.resolve(new URL('../..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
const guides = exploreCatalog.guides

test('the catalog has no problem and no category is empty', () => {
  assert.deepEqual(catalogProblems(exploreCatalog), [])
  for (const category of exploreCatalog.categories) assert.ok(guides.some((guide) => guide.category === category.key), `empty category ${category.key}`)
})

test('every picture exists as a small WebP of the stated size, and no picture is unused', async () => {
  const used = new Set()
  for (const guide of guides) {
    for (const figure of guide.figures ?? []) {
      const file = path.join(root, 'public', figure.src)
      assert.ok(existsSync(file), `${guide.key}: ${figure.src} is missing`)
      used.add(path.basename(file))
      assert.ok(statSync(file).size <= 120 * 1024, `${figure.src} is over 120 KB`)
      const meta = await sharp(file).metadata()
      assert.equal(meta.format, 'webp')
      assert.equal(meta.width, figure.width * 2, `${figure.src} width`)
      assert.equal(meta.height, figure.height * 2, `${figure.src} height`)
      assert.ok(figure.alt.trim().length >= 20, `${figure.src} needs a descriptive alternative text`)
    }
  }
  const files = readdirSync(path.join(root, 'public/explore')).filter((name) => name.endsWith('.webp'))
  assert.deepEqual(files.filter((name) => !used.has(name)), [], 'pictures no guide uses')
})

test('every guide links to a page that exists, and every demonstration it names exists', () => {
  for (const guide of guides) {
    if (guide.href) {
      const segments = guide.href.split('?')[0].split('/').filter(Boolean)
      assert.ok(existsSync(path.join(root, 'app', ...segments, 'page.tsx')), `${guide.key}: ${guide.href} is not a page`)
    }
    if (guide.demo) assert.ok(EXPLORE_DEMOS.includes(guide.demo), `${guide.key}: unknown demonstration`)
  }
})

test('the words are plain: no engineering terms, no repeated steps, one idea per step', () => {
  for (const guide of guides) {
    const text = [guide.title, guide.summary, guide.purpose, guide.example, ...guide.steps].join(' ')
    assert.doesNotMatch(text, /\b(API|RLS|SQL|JSON|cron|migration|endpoint|database|webhook|cache|token)\b/i, guide.key)
    assert.equal(new Set(guide.steps).size, guide.steps.length, `${guide.key}: a step is repeated`)
    assert.ok(guide.steps.length <= 6, `${guide.key}: more than six steps`)
  }
})

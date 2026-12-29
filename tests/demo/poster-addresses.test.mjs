// The demo's shows have posters of its own (/demo-art/posters/…), which are paths and not links. A demo build and the demo's database take exactly
// those; everything else is held to the production rule, and a production build and database take none of them (FT-0297, demo/database.mjs).
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { buildDemoDatabase } from '../../demo/database.mjs'

const OWN = ['/demo-art/posters/p01.webp', '/demo-art/posters/x12.webp']
const LINKS = ['https://a.example.test/poster.jpg', 'http://a.example.test/a b?c=d#e']
const REFUSED = [
  // schemes that run or read something
  'javascript:alert(1)', 'data:image/svg+xml,<svg/>', 'file:///etc/passwd', 'ftp://a.example.test/a.webp', 'java\nscript:alert(1)',
  // addresses that lead to another site
  '//a.example.test/demo-art/posters/p01.webp', '/\\a.example.test/p01.webp', '/api/auth/redirect?to=https://a.example.test',
  // ways out of the folder, and other places in it
  '/demo-art/posters/../../api/profile', '/demo-art/posters/%2e%2e/p01.webp', '/demo-art/posters/a/b.webp', '/demo-art/posters/..webp', '/demo-art/private/p01.webp', '/demo-art/posters/',
  // more than the path
  '/demo-art/posters/p01.webp?next=//a.example.test', '/demo-art/posters/p01.webp#a', '/demo-art/posters/p01.webp\n', ' /demo-art/posters/p01.svg', '/demo-art/posters/P01.WEBP', `/demo-art/posters/${'a'.repeat(61)}.webp`,
  'demo-art/posters/p01.webp', 'posters/p01.webp', 'not a link',
]

/** The application's own check, in a process of its own: whether a build is a demo is fixed when the code is loaded. */
function application(demo) {
  const code = `await import('./tests/helpers/app/load-app-typescript.mjs')
    const { validatePosterUrl, validateUrl } = await import('./lib/validation.ts')
    console.log(JSON.stringify(JSON.parse(process.argv[1]).map((url) => [validatePosterUrl(url), validateUrl(url)])))`
  const env = { ...process.env, NEXT_PUBLIC_SHOW_TRACKER_DEMO: demo ? '1' : '' }
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', code, '--', JSON.stringify([...OWN, ...LINKS, ...REFUSED])],
    { cwd: fileURLToPath(new URL('../../', import.meta.url)), encoding: 'utf8', env })
  assert.equal(run.status, 0, run.stderr)
  const answers = JSON.parse(run.stdout)
  return [...OWN, ...LINKS, ...REFUSED].map((url, i) => ({ url, poster: answers[i][0], link: answers[i][1] }))
}

test('the application takes the demo\'s own posters in a demo build only, and only as a poster', () => {
  for (const demo of [true, false]) {
    for (const { url, poster, link } of application(demo)) {
      const own = OWN.includes(url)
      assert.equal(poster.isValid, LINKS.includes(url) || (demo && own), `${demo ? 'demo' : 'production'} poster ${JSON.stringify(url)}`)
      assert.equal(link.isValid, LINKS.includes(url), `${demo ? 'demo' : 'production'} link ${JSON.stringify(url)}`)
      if (poster.isValid) assert.equal(poster.sanitizedValue, url)
    }
  }
})

test('the demo\'s database takes its own posters and keeps every other rule', async () => {
  const { db } = await buildDemoDatabase({ today: '2026-12-13' })
  try {
    assert.ok((await db.query("select count(*)::int as n from public.shows where poster_url ~ '^/demo-art/posters/'")).rows[0].n > 50, 'the seed\'s posters are there')
    const [show] = (await db.query("select id, poster_url from public.shows where poster_url like '/demo-art/%' limit 1")).rows
    const [{ user_id: member }] = (await db.query('select user_id from public.app_admins limit 1')).rows
    const set = async (column, value) => {
      await db.exec('begin')
      try {
        await db.query("select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)", [JSON.stringify({ sub: member, role: 'authenticated' }), member])
        await db.query(`update public.shows set ${column} = $2 where id = $1`, [show.id, value])
        return 'taken'
      } catch (error) {
        assert.equal(error.code, '22023', error.message)
        return 'refused'
      } finally { await db.exec('rollback') }
    }
    for (const url of [...OWN.filter((url) => url !== show.poster_url), 'https://a.example.test/poster.jpg', null]) assert.equal(await set('poster_url', url), 'taken', String(url))
    // The database looks at the scheme, the length and line breaks of a link; the application is stricter and is tested above.
    for (const url of REFUSED.filter((url) => url !== 'not a link')) assert.equal(await set('poster_url', url), 'refused', JSON.stringify(url))
    for (const column of ['ticket_url', 'google_photos_url', 'spotify_url', 'apple_music_url']) assert.equal(await set(column, OWN[0]), 'refused', column)
    assert.equal(await set('title', 'x'.repeat(101)), 'refused')
  } finally { await db.close() }
})

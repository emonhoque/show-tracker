// Every request the server makes to an outside service must end by itself: a service that never answers would otherwise
// hold a page until the platform stops it. This lists those requests, so a new one is noticed here.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const root = fileURLToPath(new URL('../../', import.meta.url))

const files = ['lib', 'app'].flatMap((folder) => readdirSync(join(root, folder), { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name))
  .map((entry) => relative(root, join(entry.parentPath, entry.name)).replaceAll('\\', '/')))
const read = (file) => readFileSync(join(root, file), 'utf8')

/** The text of a call from its opening bracket to the matching one. */
function callAt(source, open) {
  let depth = 0
  for (let at = open; at < source.length; at++) {
    if (source[at] === '(') depth += 1
    if (source[at] === ')' && (depth -= 1) === 0) return source.slice(open, at + 1)
  }
  return source.slice(open)
}
const withoutComments = (source) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')

/** Calls that leave the server, with the file that makes them: any in server code, and any to a full address elsewhere. */
function outbound() {
  const found = []
  for (const file of files) {
    const source = withoutComments(read(file))
    const server = /^import 'server-only'/m.test(source) || file.startsWith('app/api/') || file.endsWith('.server.ts')
    for (const match of source.matchAll(/(?<![.\w])(?:fetch|doFetch|fetchImpl|\(input\.fetch \?\? fetch\))\(|webpush\.sendNotification\(/g)) {
      const call = callAt(source, match.index + match[0].length - 1)
      if (server || /^\(\s*['"`]https?:/.test(call)) found.push({ file, call })
    }
  }
  return found
}

test('each request to an outside service carries a time limit', () => {
  const requests = outbound()
  for (const { file, call } of requests) assert.match(call, /\bsignal\b|\btimeout:/, `${file} makes a request with no time limit: ${call.slice(0, 120)}`)
  // A new outside request belongs in this list, and should go through lib/integrations/request.server.ts.
  assert.deepEqual([...new Set(requests.map(({ file }) => file))].sort(), [
    'app/api/image-proxy/route.ts',
    'lib/apple-music.server.ts',
    'lib/email/resend.server.ts',
    'lib/integrations/request.server.ts',
    'lib/notifications/push.server.ts',
    'lib/popularity/songstats.ts',
  ])
})

test('each request to the file store carries a time limit', () => {
  const found = {}
  for (const file of files) {
    const source = withoutComments(read(file))
    if (!/from '@vercel\/blob'/.test(source)) continue
    found[file] = [...source.matchAll(/(?<![.\w])(put|head|del|copy|list)\(/g)].map((match) => {
      const call = callAt(source, match.index + match[0].length - 1)
      assert.match(call, /\babortSignal\b/, `${file} calls the file store with no time limit: ${match[1]}${call.slice(0, 100)}`)
      assert.match(source.slice(0, match.index), /withinStoreLimit\(\(abortSignal\) => $/, `${file}: ${match[1]} belongs inside withinStoreLimit (lib/blob-store.server.ts)`)
      return match[1]
    })
  }
  assert.deepEqual(found, {
    'lib/accounts/job.server.ts': ['del'],
    'lib/accounts/records.server.ts': ['put', 'list', 'del'],
    'lib/infrastructure/usage.server.ts': ['list'],
    'lib/profile-photo.server.ts': ['del', 'put'],
    'lib/show-import/posters.server.ts': ['head', 'put', 'del'],
    'lib/upload-route.server.ts': ['put', 'head'],
  })
})

test('the guarded request, with the services that use it, and the Spotify client stay in server code', () => {
  assert.deepEqual(files.filter((file) => /from '@\/lib\/integrations\/request\.server'/.test(read(file))).sort(), ['lib/admin-alerts/pushover.server.ts', 'lib/admin-alerts/services.server.ts', 'lib/infrastructure/supabase.server.ts', 'lib/monitoring/heartbeat.server.ts', 'lib/nearby/openrouteservice.server.ts', 'lib/spotify.ts', 'lib/weather/abroad.server.ts', 'lib/weather/service.server.ts'])
  for (const file of files) {
    if (/^\s*['"]use client['"]/.test(read(file))) assert.doesNotMatch(read(file), /from '@\/lib\/spotify'/, file)
  }
})

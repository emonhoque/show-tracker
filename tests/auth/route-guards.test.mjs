// Every handler under app/api checks who is asking by itself. The proxy refuses a request without a session before any handler runs, so a handler that
// forgot its own check would look right in every other test; this one reads the handlers.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'

const api = new URL('../../app/api/', import.meta.url)
const routes = readdirSync(api, { recursive: true }).map((file) => String(file).replaceAll('\\', '/')).filter((file) => file.endsWith('route.ts'))

/** What a handler may begin with. A member's session: */
const MEMBER = ['getAuthenticatedUser(', 'getActiveMember(', 'readAuthenticatedUser(', 'readAsMember(', 'memberGet(', 'journalRoute(', 'studioRoute(', 'companionSession(', 'handleImageUpload(', 'sharingSession(',
  // Also a member whose account is scheduled to be deleted, for the download of their own data alone (V2.3.7):
  'exportingMember(']
/** An administrator, or whoever holds the permission of the area (V2.3.6), asked of the database: */
const ADMIN = ['requireAdmin(', 'adminSession(', 'importAdminSession(', 'requirePermission(', 'permissionSession(']
/** No session, a secret of its own. Nothing is added here without a decision. */
const SECRET = { 'badges/backfill': 'isAuthorizedCronRequest(', 'calendar/feed': 'calendarBearerToken(' }
/** Open to anybody, by the owner's decision (DEC-1054): whether the application and its database answer, for a monitor outside. Not there until it is turned on, and
 *  they say yes or no and nothing else (tests/administration/monitoring.test.mjs). */
const OPEN = { 'health': 'healthChecksOn(', 'health/database': 'healthChecksOn(' }

const METHODS = 'GET|HEAD|POST|PUT|PATCH|DELETE'
/** Each exported handler with its text, and the functions of the same file it may hand over to. */
function handlers(source) {
  const starts = [...source.matchAll(new RegExp(`^export (?:(?:async )?function|const) (${METHODS})\\b|^(?:async )?function (\\w+)|^const (\\w+) = `, 'gm'))]
  const blocks = starts.map((start, index) => ({ method: start[1], name: start[2] ?? start[3], text: source.slice(start.index, starts[index + 1]?.index) }))
  const helpers = blocks.filter((block) => !block.method)
  return blocks.filter((block) => block.method).map(({ method, text }) => {
    let all = text
    for (let before = ''; before !== all;) {
      before = all
      for (const helper of helpers) if (new RegExp(`\\b${helper.name}\\b`).test(all) && !all.includes(helper.text)) all += helper.text
    }
    return { method, text: all }
  })
}
const uses = (text, names) => names.some((name) => text.includes(name))

test('every API handler asks for a session, an administrator or its own secret', () => {
  assert.ok(routes.length > 150, `only ${routes.length} routes were found`)
  const open = []
  for (const file of routes) {
    const path = file.replace(/\/route\.ts$/, '')
    const found = handlers(readFileSync(new URL(file, api), 'utf8'))
    assert.ok(found.length, `${file} exports no handler this test can read`)
    for (const { method, text } of found) {
      const guarded = path.startsWith('cron/') ? text.includes('cronRoute(') : path in SECRET ? text.includes(SECRET[path]) : path in OPEN ? text.includes(OPEN[path]) : uses(text, [...MEMBER, ...ADMIN])
      if (!guarded) open.push(`${method} /api/${path}`)
    }
  }
  assert.deepEqual(open, [])
})

test('every address with "admin" in it asks for an administrator', () => {
  const weak = routes.filter((file) => /(^|\/)admin\//.test(file)).flatMap((file) =>
    handlers(readFileSync(new URL(file, api), 'utf8')).filter(({ text }) => !uses(text, ADMIN)).map(({ method }) => `${method} /api/${file}`))
  assert.deepEqual(weak, [])
})

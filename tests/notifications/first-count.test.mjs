// The unread count comes with the page, so an opened page asks for its notifications a minute later and not at once (FT-0227).
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { act, createElement } from 'react'
import { installDom } from '../helpers/ui/jsdom-env.mjs'
import { stubResolution, transpileTsx } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

const root = new URL('../../', import.meta.url)
registerHooks({
  resolve(specifier, context, next) {
    return stubResolution({
      'server-only': 'export {}',
      '@/components/ui/toast': 'export const useToast = () => ({ showToast() {} })',
      '@/lib/auth/signed-in-member': 'export const signedInMember = async () => globalThis.countSession',
      '@/lib/supabase/project-guard': 'export const isDemoMode = () => globalThis.countDemo === true',
    }, specifier) ?? next(specifier, context)
  },
  load(url, context, next) {
    return url.startsWith(root.href) && url.endsWith('.tsx') ? transpileTsx(url) : next(url, context)
  },
})
const { readUnreadCount } = await import('../../lib/notifications/unread.server.ts')

function counting(answer) {
  const asked = []
  const chain = { select: (...args) => { asked.push(['select', ...args]); return chain }, is: (...args) => { asked.push(['is', ...args]); return chain }, then: (resolve, reject) => Promise.resolve(answer).then(resolve, reject) }
  return { asked, session: { userId: 'me', supabase: { from: (table) => { asked.push(['from', table]); return chain } } } }
}

test('the count is the member\'s own, of what is neither read nor dismissed, and no answer is no count', async () => {
  const { asked, session } = counting({ count: 3, error: null })
  globalThis.countSession = session
  assert.equal(await readUnreadCount(), 3)
  assert.deepEqual(asked, [['from', 'notifications'], ['select', 'id', { count: 'exact', head: true }], ['is', 'read_at', null], ['is', 'dismissed_at', null]])
  globalThis.countSession = counting({ count: null, error: { code: 'XX000' } }).session
  assert.equal(await readUnreadCount(), null)
  globalThis.countSession = null
  assert.equal(await readUnreadCount(), null, 'no member')
  globalThis.countSession = session
  globalThis.countDemo = true
  assert.equal(await readUnreadCount(), null, 'Demo Mode has no notifications')
  globalThis.countDemo = false
})

async function opened(props, run) {
  const env = installDom()
  const asked = []
  const saved = globalThis.fetch
  globalThis.fetch = async (url) => { asked.push(url); return Response.json({ items: [], unread: 7 }) }
  const { createRoot } = await import('react-dom/client')
  const { NotificationsProvider, useNotifications } = await import('../../components/notifications/NotificationsProvider.tsx')
  const Count = () => createElement('p', null, String(useNotifications().unread))
  const app = createRoot(env.window.document.getElementById('root'))
  const draw = async (next) => {
    await act(async () => { app.render(createElement(NotificationsProvider, { enabled: true, ...next }, createElement(Count))) })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)) })
  }
  try { await draw(props); await run({ asked, draw, count: () => env.window.document.body.textContent }) } finally {
    await act(async () => { app.unmount() })
    globalThis.fetch = saved
    env.restore()
  }
}

test('a page that brings the count shows it and asks for nothing; the server\'s next one replaces it', async () => {
  await opened({ unread: 3, readAt: 1000 }, async ({ asked, draw, count }) => {
    assert.equal(count(), '3')
    assert.deepEqual(asked, [])
    await draw({ unread: 1, readAt: 2000 })
    assert.equal(count(), '1')
    assert.deepEqual(asked, [])
  })
})

test('a page without the count asks for it at once', async () => {
  await opened({ unread: null, readAt: 1000 }, async ({ asked, count }) => {
    assert.equal(asked.length, 1)
    assert.match(asked[0], /^\/api\/notifications\?filter=unread&limit=10&since=1970-01-01T00%3A00%3A01\.000Z$/, 'from the moment the page was read')
    assert.equal(count(), '7')
  })
})

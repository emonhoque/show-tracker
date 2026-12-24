// FT-0202: the Passport has its own page and tab; the list is a real, remembered choice; an empty Passport says how stamps are earned. Synthetic data only.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { registerHooks } from 'node:module'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { transpileTsx } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

registerHooks({
  resolve: (specifier, context, next) => (specifier.endsWith('.css') ? { shortCircuit: true, url: 'data:text/javascript,' } : next(specifier, context)),
  load: (url, context, next) => (url.endsWith('/PassportList.tsx') ? transpileTsx(url, { es2022: true }) : next(url, context)),
})
const { PassportList } = await import('../../components/passport/PassportList.tsx')
const { parsePassportView } = await import('../../components/passport/use-passport-view.ts')
const { buildPassport } = await import('../../lib/passport.ts')
const read = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8')

test('Goals and Passport are two Profile tabs with their own pages', () => {
  const tabs = read('components/ProfileTabs.tsx')
  assert.match(tabs, /href: '\/profile\/goals', label: 'Goals'/)
  assert.match(tabs, /href: '\/profile\/passport', label: 'Passport'/)
  assert.doesNotMatch(tabs, /Goals & Passport/)
  assert.doesNotMatch(read('app/profile/goals/page.tsx'), /Passport/)
})

test('only the exact saved value shows the list; anything else is the booklet', () => {
  assert.equal(parsePassportView('list'), true)
  for (const value of [null, undefined, '', 'booklet', 'LIST', 'true']) assert.equal(parsePassportView(value), false)
})

test('the page offers the list and the booklet, loading and failure states', () => {
  const views = read('components/passport/PassportViews.tsx')
  assert.match(views, /'Show as booklet' : 'Show as list'/)
  assert.match(read('app/profile/passport/page.tsx'), /fallback=\{<PassportLoading \/>\}/)
  assert.match(read('components/passport/PassportBody.tsx'), /if \(!data\) return <PassportFailure \/>/)
})

test('an empty Passport says in one sentence how stamps are earned', () => {
  assert.match(renderToStaticMarkup(createElement(PassportList, { passport: buildPassport([]) })), /stamped here after you mark a show as Going/)
})

test('signing out forgets which stamps were seen, and the server reads only the member\'s own rows', () => {
  assert.match(read('lib/sign-out-client.ts'), /clearAllPassportSeen\(\)/)
  const server = read('lib/passport.server.ts')
  assert.match(server, /\.eq\('rsvps\.user_id', userId\)\.eq\('rsvps\.status', 'going'\)/)
  assert.match(server, /readGoingShows\(db, userId\)[\s\S]*\.slice\(0, PLANNED_SHOWS\)/, 'the nearest plans, from the member\'s own Going shows')
  assert.doesNotMatch(server, /createAdminClient|service_role/)
})

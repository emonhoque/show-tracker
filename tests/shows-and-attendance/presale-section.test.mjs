// The Presales section of a show page (FT-0314): what each member sees and who gets the controls. Nothing here reaches
// Supabase, the network or Discord: fetch is stubbed.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { createElement } from 'react'
import { installDom } from '../helpers/ui/jsdom-env.mjs'
import { transpileTsx, stubResolution } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

const root = new URL('../../', import.meta.url)
const SHOW = '3140d000-0000-4000-8000-0000000000a1'
registerHooks({
  resolve(specifier, context, next) {
    const stubbed = stubResolution({ 'server-only': '' }, specifier)
    if (stubbed) return stubbed
    if (specifier.endsWith('.css')) return { shortCircuit: true, url: 'data:text/javascript,' }
    if (specifier.startsWith('@/')) {
      const base = fileURLToPath(new URL(specifier.slice(2), root))
      if (existsSync(base + '.tsx')) return { shortCircuit: true, url: new URL(specifier.slice(2) + '.tsx', root).href }
    }
    return next(specifier, context)
  },
  load(url, context, next) {
    if (!url.endsWith('.tsx') || !url.startsWith(root.href)) return next(url, context)
    return transpileTsx(url)
  },
})

const { ShowPresales } = await import('../../components/ShowPresales.tsx')
const { ToastProvider } = await import('../../components/ui/toast.tsx')

const presale = (over = {}) => ({
  id: '3140d000-0000-4000-8000-0000000000b1', show_id: SHOW, presale_type: 'fan_club', starts_at: '2027-02-12T15:00:00.000Z', time_zone: 'America/New_York',
  provider: 'Ticketmaster', link: 'https://example.test/sale', shareable_code: 'FAN2027', cancelled_at: null, can_manage: false, reminder_state: 'scheduled', reminder_at: '2027-02-12T14:45:00.000Z', announcement_state: 'announced', ...over,
})

async function mount(presales, run) {
  const { window, restore } = installDom()
  const requests = []
  const original = globalThis.fetch
  globalThis.fetch = async (input, init = {}) => {
    requests.push({ url: String(input), method: init.method ?? 'GET' })
    return Response.json(init.method && init.method !== 'GET' ? { ok: true } : { presales })
  }
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const reactRoot = createRoot(window.document.getElementById('root'))
  try {
    await act(async () => { reactRoot.render(createElement(ToastProvider, null, createElement(ShowPresales, { showId: SHOW }))) })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    await run({ window, act, document: window.document, requests })
  } finally {
    await act(() => reactRoot.unmount())
    globalThis.fetch = original
    restore()
  }
}
const buttons = (document) => [...document.querySelectorAll('button')].map((b) => b.textContent.trim())

test('every member sees the presale, its time with the zone named, its shareable code and a link that opens safely', async () => {
  await mount([presale()], ({ document, requests }) => {
    const text = document.body.textContent
    assert.match(text, /Fan club presale/)
    assert.match(text, /Ticketmaster/)
    assert.match(text, /Fri, Feb 12, 2027, 10:00 AM EST/)
    assert.match(text, /FAN2027/)
    assert.match(text, /Discord reminder scheduled/)
    assert.match(text, /Announced in Discord/)
    const link = document.querySelector('a[href="https://example.test/sale"]')
    assert.equal(link.getAttribute('rel'), 'noopener noreferrer')
    assert.equal(link.getAttribute('target'), '_blank')
    assert.deepEqual(requests.map((r) => r.url), [`/api/shows/${SHOW}/presales`])
  })
})

test('a member who cannot manage the presale gets no edit or cancel controls; one who can, gets both', async () => {
  await mount([presale({ can_manage: false })], ({ document }) => {
    assert.equal(buttons(document).some((label) => /Edit|Cancel presale/.test(label)), false)
  })
  await mount([presale({ can_manage: true })], ({ document }) => {
    const labels = buttons(document)
    assert.ok(labels.some((label) => /Edit/.test(label)) && labels.some((label) => /Cancel presale/.test(label)), labels.join('|'))
  })
})

test('a cancelled presale shows no code, link or controls, and the other reminder states are said in words', async () => {
  await mount([presale({ cancelled_at: '2027-01-01T00:00:00Z', reminder_state: 'cancelled', can_manage: true })], ({ document }) => {
    assert.doesNotMatch(document.body.textContent, /FAN2027/)
    assert.equal(document.querySelector('a[href^="https://example.test"]'), null)
    assert.equal(buttons(document).some((label) => /Edit|Cancel presale/.test(label)), false)
  })
  for (const [state, words] of [['sent', /Discord reminder sent/], ['failed', /Discord reminder failed/], ['uncertain', /Discord reminder not confirmed/], ['not_sent', /was not sent/], ['none', /No Discord reminder/], ['delivering', /Sending the Discord reminder/]]) {
    await mount([presale({ reminder_state: state })], ({ document }) => assert.match(document.body.textContent, words, state))
  }
})

test('an empty list says so, and adding is offered', async () => {
  await mount([], ({ document }) => {
    assert.match(document.body.textContent, /No presales yet/)
    assert.ok(buttons(document).some((label) => /Add presale/.test(label)))
  })
})

test('the Presales box is closed until opened, and its heading still says how many there are', async () => {
  await mount([presale({}), presale({ id: 'p2' })], ({ document }) => {
    const toggle = document.querySelector('#show-presales-title button')
    assert.equal(toggle.getAttribute('aria-expanded'), 'false')
    assert.equal(document.getElementById(toggle.getAttribute('aria-controls')).hidden, true)
    assert.match(toggle.textContent, /Presales.*2 presales/)
  })
})

test('the link of a presale reminder opens the Presales box and brings it into view, also on a page that is already open', async () => {
  await mount([presale()], async ({ document, window, act }) => {
    const toggle = document.querySelector('#show-presales-title button')
    const box = document.getElementById('presales')
    let shown = 0
    box.scrollIntoView = () => { shown += 1 }
    globalThis.requestAnimationFrame = (run) => { run(); return 0 }
    try {
      window.location.hash = '#lineup'
      await act(async () => { window.dispatchEvent(new window.Event('hashchange')) })
      assert.deepEqual([toggle.getAttribute('aria-expanded'), shown], ['false', 0])
      window.location.hash = '#presales'
      await act(async () => { window.dispatchEvent(new window.Event('hashchange')) })
      assert.equal(toggle.getAttribute('aria-expanded'), 'true')
      assert.ok(shown > 0)
    } finally {
      delete globalThis.requestAnimationFrame
    }
  })
})

// V2.1 acceptance C-2: there is no member subscription, so neither the cancel dialog nor the changelog may speak of one.
test('the cancel dialog and the changelog describe the group reminder in Discord, not a member subscription', async () => {
  const { readFileSync } = await import('node:fs')
  const source = readFileSync(new URL('components/ShowPresales.tsx', root), 'utf8')
  assert.match(source, /Nobody is reminded of it any more, and an announcement already posted in Discord is removed\./)
  assert.doesNotMatch(source, /subscri/i)
  const changelog = readFileSync(new URL('CHANGELOG.md', root), 'utf8')
  const entry = changelog.split('\n').find((line) => line.startsWith('- **Presales on the show page**'))
  assert.ok(entry, 'the entry exists')
  assert.match(entry, /the group is reminded in Discord shortly before each presale starts\. Members do not subscribe individually\./)
  assert.doesNotMatch(entry, /members can subscribe/i)
})

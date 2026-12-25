// A page opened by a phone is drawn by the server with the answers it brings, and the browser takes over exactly that: the same content in
// a hydration that React does not complain about, also where this tab remembers something of the page or the member uses Compact cards.
// Real components, rendered by React's own server renderer and hydrated in jsdom. No network. All data is synthetic.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { act, createElement, useState } from 'react'
import { installDom } from '../helpers/ui/jsdom-env.mjs'
import { transpileTsx } from '../helpers/app/tsx-loader.mjs'

const root = new URL('../../', import.meta.url)
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'next/navigation') return next('next/navigation.js', context)
    const from = context.parentURL ?? ''
    const own = specifier.startsWith('@/') ? new URL(specifier.slice(2), root)
      : specifier.startsWith('.') && from.startsWith(root.href) && !from.includes('/node_modules/') ? new URL(specifier, from) : null
    if (own) for (const end of ['.tsx', '.ts']) {
      const url = new URL(own.href + end)
      if (existsSync(url)) return { shortCircuit: true, url: url.href }
    }
    return next(specifier, context)
  },
  load: (url, context, next) => url.startsWith(root.href) && url.endsWith('.tsx') ? transpileTsx(url) : next(url, context),
})
const { PageAnswersProvider, useFirstAnswer, useOpensDrawn } = await import('../../lib/page-answers.tsx')
const { PageContent } = await import('../../components/PageContent.tsx')
const { useRemembered } = await import('../../lib/page-memory.ts')

function Rows() {
  const [open] = useRemembered('open', false)
  return createElement('p', { 'aria-expanded': open }, open ? 'open row' : 'closed row')
}
function Page({ remembered }) {
  const drawn = useOpensDrawn()
  const first = useFirstAnswer('/api/shows/a')
  const [memory] = useState(() => new Map(typeof window === 'undefined' ? [] : remembered))
  return createElement(PageContent, { memory, className: 'page' }, drawn && first ? [createElement('h1', { key: 'h' }, first.data.title), createElement(Rows, { key: 'r' })] : 'Loading')
}
const tree = (phone, remembered = []) => createElement(PageAnswersProvider, { member: 'ann', at: Date.now(), phone, answers: { '/api/shows/a': '{"title":"Night One"}' } }, createElement(Page, { remembered }))

/** The server's markup, then what the page holds once the browser has taken it over, and React's complaints. */
async function open(phone, remembered) {
  const { renderToString } = await import('react-dom/server')
  const html = renderToString(tree(phone, remembered))
  const { window, restore } = installDom({ url: 'http://localhost/' })
  try {
    const { hydrateRoot } = await import('react-dom/client')
    const container = window.document.getElementById('root')
    container.innerHTML = html
    const heading = container.querySelector('h1')
    const problems = []
    let reactRoot
    await act(async () => { reactRoot = hydrateRoot(container, tree(phone, remembered), { onRecoverableError: (error) => problems.push(error.message) }) })
    const result = { html, text: container.textContent, expanded: container.querySelector('p')?.getAttribute('aria-expanded'), kept: heading !== null && heading === container.querySelector('h1'), problems }
    await act(() => reactRoot.unmount())
    return result
  } finally { restore() }
}

test('a phone gets the content from the server, and the browser keeps those very elements', async () => {
  const page = await open(true)
  assert.match(page.html, /<h1>Night One<\/h1>/)
  assert.deepEqual([page.text, page.kept, page.problems], ['Night Oneclosed row', true, []])
})

test('a wider screen waits for the browser, which knows its arrangement', async () => {
  const page = await open(false)
  assert.doesNotMatch(page.html, /Night One/)
  assert.deepEqual([page.text, page.problems], ['Night Oneclosed row', []])
})

test('what this tab remembers is put back right after, never in a disagreement with the server', async () => {
  const page = await open(true, [['open', true]])
  assert.match(page.html, /closed row/)
  assert.deepEqual([page.text, page.expanded, page.problems], ['Night Oneopen row', 'true', []])
})

const { ReturningPage } = await import('../../components/ReturningPage.tsx')
const { useReturnMemory, listState } = await import('../../lib/navigation-history.ts')
const { useRememberedIn } = await import('../../lib/page-memory.ts')

test('a page that remembers its own state is taken over as drawn, then drawn as it was left, and saves nothing in between', async () => {
  function Cabinet() {
    const memory = useReturnMemory('cabinet')
    const [by] = useRememberedIn(memory, 'by', 'kind')
    return createElement('p', null, useOpensDrawn() ? `by ${by}` : 'Loading')
  }
  const page = (phone) => createElement(PageAnswersProvider, { member: 'ann', at: Date.now(), phone, answers: {} }, createElement(ReturningPage, { pageKey: 'cabinet' }, createElement(Cabinet)))
  const { renderToString } = await import('react-dom/server')
  for (const [phone, back, expected] of [[true, true, 'by year'], [true, false, 'by kind'], [false, true, 'by year'], [false, false, 'by kind']]) {
    const html = renderToString(page(phone))
    assert.match(html, phone ? /by kind/ : /Loading/)
    const { window, restore } = installDom({ url: 'http://localhost/' })
    try {
      window.performance.getEntriesByType = (type) => (type === 'navigation' ? [{ type: back ? 'back_forward' : 'navigate' }] : [])
      globalThis.performance.getEntriesByType = window.performance.getEntriesByType
      globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0)
      globalThis.cancelAnimationFrame = clearTimeout
      listState.save('cabinet', { by: 'year' })
      const saves = []
      const save = listState.save
      listState.save = (key, value) => { saves.push(value.by); save(key, value) }
      const { hydrateRoot } = await import('react-dom/client')
      const container = window.document.getElementById('root')
      container.innerHTML = html
      const problems = []
      let reactRoot
      await act(async () => { reactRoot = hydrateRoot(container, page(phone), { onRecoverableError: (error) => problems.push(error.message) }) })
      assert.deepEqual([container.textContent, problems, saves], [expected, [], []], `phone ${phone}, back ${back}`)
      await act(() => reactRoot.unmount())
      assert.deepEqual(saves, [expected.slice(3)], 'saved once, as it was, when the member leaves')
      listState.save = save
    } finally { restore() }
  }
})

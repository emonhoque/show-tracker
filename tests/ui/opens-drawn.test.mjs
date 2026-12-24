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
    if (specifier.startsWith('@/')) for (const end of ['.tsx', '.ts']) {
      const url = new URL(specifier.slice(2) + end, root)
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

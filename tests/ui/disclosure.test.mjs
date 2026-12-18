// Disclosure (components/ui/disclosure.tsx): the shared expandable section used across Settings. It starts closed, its
// header is the only control, and the body stays mounted while closed so a half-typed form survives a collapse.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { mount, root } from '../helpers/ui/route-harness.mjs'

const load = async () => {
  const { Disclosure } = await import(new URL('components/ui/disclosure.tsx', root).href)
  return {
    default: () => createElement('div', null,
      createElement(Disclosure, { title: 'Server', summary: 'Server 123', status: 'Set', as: 'h2' }, createElement('input', { id: 'draft', defaultValue: '' })),
      createElement(Disclosure, { title: 'Open at first', defaultOpen: true }, createElement('p', null, 'Body'))),
  }
}
test('Disclosure: closed by default, one button opens and closes it, and the body keeps what was typed', async (t) => {
  await mount(t, load, {}, async (view) => {
    const triggers = [...view.container.querySelectorAll('.disclosure-trigger')]
    assert.equal(triggers.length, 2)
    const [first, second] = triggers
    assert.equal(first.getAttribute('aria-expanded'), 'false', 'closed by default')
    assert.equal(second.getAttribute('aria-expanded'), 'true', 'defaultOpen starts it open')

    const panel = view.window.document.getElementById(first.getAttribute('aria-controls'))
    assert.ok(panel.hidden, 'the closed body is hidden')
    assert.equal(panel.getAttribute('aria-labelledby'), first.id, 'the body is named by its header')
    assert.equal(first.closest('h2')?.tagName, 'H2', 'the heading level is the page’s choice')
    assert.match(first.textContent, /Server.*Server 123.*Set/, 'the header shows the title, the one-line summary and the status while closed')

    await view.click(first.textContent.trim())
    assert.equal(first.getAttribute('aria-expanded'), 'true')
    assert.equal(panel.hidden, false)

    const input = view.window.document.getElementById('draft')
    input.value = 'typed'
    await view.click(first.textContent.trim())
    assert.equal(panel.hidden, true)
    assert.equal(view.window.document.getElementById('draft'), input, 'the body stays mounted while closed')
    assert.equal(input.value, 'typed', 'what was typed survives a collapse')
  })
})

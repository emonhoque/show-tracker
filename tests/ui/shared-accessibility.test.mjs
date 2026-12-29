// What the shared controls promise somebody who uses a keyboard, a screen reader or a thumb: a message is read out also while a dialog is
// open, the focus stays inside a dialog and goes back where it was, Escape empties a search before it closes anything, a control says what it
// belongs to, and it can be told from the page and hit. Rendered in the shared jsdom harness; the colours are the palette's own. What a real
// screen reader says and how a real phone feels is not covered here (DR-410, DR-385, DR-420).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { act, createElement as h, useState } from 'react'
import { root, mount } from '../helpers/ui/route-harness.mjs'

const wait = (ms) => act(() => new Promise((resolve) => setTimeout(resolve, ms)))
const ui = (name) => import(new URL(`components/ui/${name}.tsx`, root).href)
const source = (name) => readFileSync(new URL(name, root), 'utf8')
const press = (view, node, init = {}) => act(async () => { node.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true, cancelable: true, ...init })) })
const key = (view, node, name, init = {}) => act(async () => { node.dispatchEvent(new view.window.KeyboardEvent('keydown', { key: name, code: name, bubbles: true, cancelable: true, ...init })) })
const button = (view, text) => [...view.window.document.querySelectorAll('button')].find((node) => node.textContent.trim() === text || node.getAttribute('aria-label') === text)
const announcer = (view) => view.window.document.querySelector('[data-slot="toast-announcer"]')

/** A page with a button that says something and a dialog with one that does too. */
async function toastPage() {
  const [{ ToastProvider, useToast }, { Dialog, DialogContent, DialogTitle }] = await Promise.all([ui('toast'), ui('dialog')])
  const Say = ({ children, ...toast }) => { const { showToast } = useToast(); return h('button', { type: 'button', onClick: () => showToast(toast) }, children) }
  const Page = () => {
    const [open, setOpen] = useState(false)
    return h('main', { id: 'main-content', tabIndex: -1 },
      h(Say, { title: 'Saved', description: 'Your changes are kept' }, 'Say'),
      h(Say, { title: 'Could not save', type: 'error' }, 'Fail'),
      h('button', { type: 'button', onClick: () => setOpen(true) }, 'Open'),
      h(Dialog, { open, onOpenChange: setOpen }, h(DialogContent, { 'aria-describedby': undefined }, h(DialogTitle, null, 'Sample'), h(Say, { title: 'Copied' }, 'Copy'))))
  }
  return { default: () => h(ToastProvider, null, h(Page)) }
}

test('a message is put into a region that is on the page before it, an error into the urgent one, once, and leaves it again', async (t) => {
  await mount(t, toastPage, {}, async (view) => {
    const [polite, urgent] = ['[role="status"]', '[role="alert"]'].map((selector) => announcer(view).querySelector(selector))
    assert.deepEqual([polite.getAttribute('aria-live'), urgent.getAttribute('aria-live'), announcer(view).textContent], ['polite', 'assertive', ''])
    await press(view, button(view, 'Say'))
    assert.deepEqual([polite.textContent, urgent.textContent], ['Saved. Your changes are kept', ''])
    await press(view, button(view, 'Fail'))
    assert.equal(urgent.textContent, 'Could not save')
    const shown = [...view.window.document.querySelectorAll('[data-slot="toast"]')]
    assert.equal(shown.length, 2)
    assert.ok(shown.every((node) => !node.closest('[role="status"], [role="alert"], [aria-live]')), 'the card itself is not read out a second time')
    await wait(2100)
    assert.equal(announcer(view).textContent, '')
  })
})

test('the message of a button inside a dialog is not hidden from a screen reader by that dialog', async (t) => {
  await mount(t, toastPage, {}, async (view) => {
    await press(view, button(view, 'Open'))
    await wait(20)
    const page = view.window.document.getElementById('root')
    assert.ok(page.closest('[aria-hidden="true"]'), 'the page behind the dialog is')
    assert.ok(!announcer(view).closest('[aria-hidden]'))
    await press(view, button(view, 'Copy'))
    assert.equal(announcer(view).querySelector('[role="status"]').textContent, 'Copied')
    await key(view, view.window.document.querySelector('[role="dialog"]'), 'Escape')
    await wait(20)
    assert.ok(!page.closest('[aria-hidden]') && !announcer(view).closest('[aria-hidden]'))
  })
})

test('a message closed from the keyboard gives the focus back; closed with a pointer it leaves the focus alone', async (t) => {
  await mount(t, toastPage, {}, async (view) => {
    const { document } = view.window
    const say = button(view, 'Say')
    await act(async () => say.focus())
    await press(view, say)
    await act(async () => button(view, 'Dismiss notification').focus())
    await press(view, button(view, 'Dismiss notification'), { detail: 0 })
    assert.equal(document.activeElement, say)

    await press(view, say)
    await act(async () => button(view, 'Dismiss notification').focus())
    say.remove()
    await press(view, button(view, 'Dismiss notification'), { detail: 0 })
    assert.equal(document.activeElement.id, 'main-content', 'the control is gone: the page')

    await press(view, button(view, 'Fail'))
    await act(async () => button(view, 'Open').focus())
    await press(view, button(view, 'Dismiss notification'), { detail: 1 })
    assert.equal(document.activeElement.textContent, 'Open')
  })
})

/** A dialog with a search in it, opened by an ordinary button. */
async function searchPage() {
  const [{ Dialog, DialogContent, DialogTitle }, { SearchField }] = await Promise.all([ui('dialog'), ui('search-field')])
  const Page = () => {
    const [open, setOpen] = useState(false), [value, setValue] = useState('')
    return h('div', null, h('button', { type: 'button', onClick: () => setOpen(true) }, 'Open'),
      h(Dialog, { open, onOpenChange: setOpen }, h(DialogContent, { 'aria-describedby': undefined }, h(DialogTitle, null, 'Pick a show'),
        h(SearchField, { label: 'Search shows', value, onValueChange: setValue }), h('button', { type: 'button' }, 'Last'))))
  }
  return { default: Page }
}

test('the focus goes into a dialog, stays in it at both ends, and returns to the button that opened it', async (t) => {
  await mount(t, searchPage, {}, async (view) => {
    const { document } = view.window
    await act(async () => button(view, 'Open').focus())
    await press(view, button(view, 'Open'))
    await wait(20)
    const dialog = document.querySelector('[role="dialog"]')
    assert.ok(dialog.contains(document.activeElement))
    const first = dialog.querySelector('input'), last = button(view, 'Close')
    await act(async () => last.focus())
    await key(view, last, 'Tab')
    assert.equal(document.activeElement, first, 'on from the last one')
    await key(view, first, 'Tab', { shiftKey: true })
    assert.equal(document.activeElement, last, 'back from the first one')
    await act(async () => button(view, 'Open').focus())
    assert.ok(dialog.contains(document.activeElement), 'the page behind cannot take it')
    await key(view, document.activeElement, 'Escape')
    await wait(20)
    assert.ok(!document.querySelector('[role="dialog"]'))
    assert.equal(document.activeElement.textContent, 'Open')
  })
})

test('Escape in a dialog empties a typed search first and closes the dialog the next time', async (t) => {
  await mount(t, searchPage, {}, async (view) => {
    const { document } = view.window
    await press(view, button(view, 'Open'))
    await wait(20)
    const input = document.querySelector('[role="dialog"] input')
    await act(async () => {
      input.focus()
      Object.getOwnPropertyDescriptor(view.window.HTMLInputElement.prototype, 'value').set.call(input, 'fred')
      input.dispatchEvent(new view.window.Event('input', { bubbles: true }))
    })
    await key(view, input, 'Escape')
    assert.ok(document.querySelector('[role="dialog"]'), 'still open')
    assert.equal(input.value, '')
    await key(view, input, 'Escape')
    await wait(20)
    assert.ok(!document.querySelector('[role="dialog"]'))
  })
})

test('the buttons of an image field say which image they are about', async (t) => {
  await mount(t, async () => {
    const { ImageDropzone } = await ui('image-dropzone')
    const props = { id: 'poster', label: 'Poster', hint: 'PNG or JPEG', hasImage: true, previewUrl: 'https://example.test/p.jpg', dragHandlers: {}, onSelect() {}, onRemove() {} }
    return { default: () => h(ImageDropzone, props) }
  }, {}, async (view) => {
    const group = button(view, 'Remove').closest('[role="group"]')
    assert.equal(view.window.document.getElementById(group.getAttribute('aria-labelledby')).textContent, 'Poster')
  })
})

// ---- Colours: a switch and a selected chip against the page, in every theme ------------------------------------------------------------
const { themeRegistry, resolvePalette } = await import('../../lib/theme-registry.ts')
const css = source('app/globals.css')
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
const luminance = (c) => c.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0)
const contrast = (a, b) => { const [hi, lo] = [luminance(rgb(a)), luminance(rgb(b))].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05) }
/** The palette entry a token stands for, through its aliases. */
const entry = (token) => (token.startsWith('--palette-') ? token.slice(10) : entry(new RegExp(`${token}:\\s*var\\((--[\\w-]+)\\);`).exec(css)[1]))

test('a switch, on or off, and a selected chip stand apart from the page in every theme and appearance', () => {
  const form = source('components/ui/form.tsx')
  assert.match(form, /data-\[state=checked\]:border-primary data-\[state=checked\]:bg-primary-fill/)
  assert.match(form, /size-4 [^"]*bg-muted-foreground [^"]*data-\[state=checked\]:bg-primary-foreground/)
  assert.match(source('components/ui/chip.tsx'), /aria-pressed:border-primary aria-pressed:bg-accent aria-pressed:text-selected-foreground/)
  const pages = ['--background', '--card', '--popover']
  // On and selected: the edge. Off: the knob, against the page and on its own track. (The edge of a field and of a switch that is off is the
  // quieter --input by design, fieldTones in lib/theme-registry.ts.)
  const pairs = [...pages.flatMap((page) => [['--primary', page, 3], ['--muted-foreground', page, 3]]),
    ['--muted-foreground', '--muted', 3], ['--primary-foreground', '--primary-fill', 3], ['--selected-foreground', '--accent', 4.5]]
  const failures = []
  for (const theme of Object.keys(themeRegistry)) for (const appearance of ['light', 'dark']) {
    const palette = resolvePalette(theme, appearance)
    for (const [front, back, least] of pairs) {
      const ratio = contrast(palette[entry(front)], palette[entry(back)])
      if (!(ratio >= least)) failures.push(`${theme}/${appearance} ${front} on ${back}: ${ratio.toFixed(2)}`)
    }
  }
  assert.equal(Object.keys(themeRegistry).length, 5)
  assert.deepEqual(failures, [])
})

test('the small controls can be pressed over more than they show, and a narrow phone does not clip a segment', () => {
  const [form, chip, buttons, segments] = ['form', 'chip', 'button', 'segmented-control'].map((name) => source(`components/ui/${name}.tsx`))
  assert.match(form, /relative inline-flex h-6 [^"]*after:absolute after:inset-x-0 after:-inset-y-\[11px\]/, 'a switch: 24 + 2 x 11 px, less its border')
  assert.match(chip, /relative inline-flex h-\[var\(--chip-height\)\][^"]*after:-inset-y-\[3px\]/)
  assert.match(buttons, /sm: "relative pointer-coarse:after:absolute[^"]*pointer-coarse:after:-inset-y-1/)
  assert.match(buttons, /"icon-sm": "relative pointer-coarse:after:absolute pointer-coarse:after:-inset-1/)
  assert.match(segments, /max-\[22\.5rem\]:whitespace-normal/)
  // The scrolling chip row has room for it, so nothing scrolls up and down.
  assert.match(chip, /overflow-x-auto px-4 py-1/)
})

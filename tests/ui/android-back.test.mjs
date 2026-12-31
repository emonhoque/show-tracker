// DR-472: Android's Back closes what is open before it leaves the page. The app's real dialogs, menus and viewers in jsdom, with an
// EMULATED Back (tests/helpers/ui/android-browser.mjs follows the HTML standard's close watchers). No Android device and no real browser
// was used: how the gesture itself looks and feels is not covered here. Synthetic data only.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'
import { act, createElement as h, useState } from 'react'
import { DESKTOP, IPHONE, installBrowser } from '../helpers/ui/android-browser.mjs'
import { json, mount, root, type } from '../helpers/ui/route-harness.mjs'

const component = async (path) => import(new URL(path, root).href)

/** The page /shows/one, reached from /shows, with `make`'s element on it. */
async function onPhone(t, make, run, browser = {}, routes = {}) {
  await mount(t, async () => ({ default: await make() }), routes, async (view) => {
    const { window } = view
    window.history.replaceState({ page: 'list' }, '', '/shows')
    window.history.pushState({ page: 'show' }, '', '/shows/one')
    const phone = installBrowser(window, browser)
    const doc = window.document
    const settle = view.settle
    const named = (label) => [...doc.querySelectorAll('button, [role="menuitem"]')].filter((one) => one.textContent.trim() === label || one.getAttribute('aria-label') === label).at(-1)
    const press = async (label) => {
      assert.ok(named(label), `missing ${label}`)
      phone.tap()
      await act(async () => named(label).dispatchEvent(new window.MouseEvent('click', { bubbles: true })))
      await settle()
    }
    const back = async () => { let taken; await act(async () => { taken = phone.back() }); await settle(); return taken }
    const open = () => [...doc.querySelectorAll('[role="dialog"], [role="menu"], [role="note"]')].filter((one) => one.dataset.state !== 'closed').length
    const entries = window.history.length
    try {
      await run({ ...view, doc, phone, press, back, open, named, path: () => window.location.pathname })
      assert.equal(window.history.length, entries, 'no history entry was added')
      while (open() > 0) await back()
    } finally { phone.undo() }
  })
}

const twoDialogs = async () => {
  const { Dialog, DialogContent, DialogDescription, DialogTitle } = await component('components/ui/dialog.tsx')
  return function Two() {
    const [outer, setOuter] = useState(false), [inner, setInner] = useState(false)
    const box = (title, open, setOpen, children) => h(Dialog, { open, onOpenChange: setOpen }, h(DialogContent, null, h(DialogTitle, null, title), h(DialogDescription, null, 'Synthetic.'), children))
    return h('div', null, h('button', { onClick: () => setOuter(true) }, 'Open outer'),
      box('Outer', outer, setOuter, h('button', { onClick: () => setInner(true) }, 'Open inner')), box('Inner', inner, setInner))
  }
}

test('Back closes the dialog and stays on the page; the next Back leaves it, and Forward returns', async (t) => {
  await onPhone(t, twoDialogs, async ({ phone, press, back, open, path, window, settle, doc }) => {
    assert.equal(phone.made(), 0, 'nothing waits for Back while nothing is open')
    await press('Open outer')
    assert.equal(await back(), true)
    assert.deepEqual([open(), path(), phone.waiting()], [0, '/shows/one', 0])
    assert.equal(doc.activeElement.textContent, 'Open outer', 'the focus is back on the button that opened it')
    assert.equal(await back(), false)
    assert.deepEqual([path(), phone.popped], ['/shows', ['/shows']])
    window.history.forward()
    await settle()
    assert.equal(path(), '/shows/one')
  })
})

test('nested dialogs close one at a time, the upper one first, also when they opened without a tap', async (t) => {
  await onPhone(t, twoDialogs, async ({ phone, press, back, open, path }) => {
    for (const taps of [true, false]) {
      if (!taps) phone.tap = () => {}
      await press('Open outer')
      await press('Open inner')
      assert.deepEqual([open(), phone.waiting()], [2, 1], 'one watcher for both')
      await back()
      assert.deepEqual([open(), phone.waiting()], [1, 1])
      await back()
      assert.deepEqual([open(), phone.waiting(), path()], [0, 0, '/shows/one'])
    }
  })
})

test('opened and closed many times, by Back or by a button, nothing piles up', async (t) => {
  await onPhone(t, twoDialogs, async ({ phone, press, back, open, path }) => {
    for (let i = 0; i < 6; i += 1) {
      await press('Open outer')
      if (i % 2) await back()
      else await press('Close')
      assert.deepEqual([open(), phone.waiting()], [0, 0])
    }
    assert.equal(await back(), false)
    assert.equal(path(), '/shows')
  })
})

test('a dialog that is saving stays; one with a question asks it first', async (t) => {
  const make = async () => {
    const { ConfirmDialog } = await component('components/ui/confirm-dialog.tsx')
    return function Confirm() {
      const [open, setOpen] = useState(false), [loading, setLoading] = useState(false)
      return h('div', null, h('button', { onClick: () => setOpen(true) }, 'Delete'), h('button', { onClick: () => setLoading(false) }, 'Saved'),
        h(ConfirmDialog, { open, onOpenChange: setOpen, loading, title: 'Delete it?', description: 'Synthetic.', confirmLabel: 'Yes', onConfirm: () => setLoading(true) }))
    }
  }
  await onPhone(t, make, async ({ press, back, open, path }) => {
    await press('Delete')
    await press('Yes')
    assert.equal(await back(), true)
    assert.deepEqual([open(), path()], [1, '/shows/one'], 'neither closed nor left while it saves')
    await press('Saved')
    await back()
    assert.equal(open(), 0)
  })
})

const item = {
  id: '50000000-0000-4000-8000-000000000001', user_id: 'fixture-member', artist_name: 'Synth Act', artist_id: null, show_id: null, name: 'Tour Tee', category: 'shirt', variant: 'Large',
  quantity: 1, condition: 'new', purchase_date: '2026-10-10', purchase_price_minor: 3500, currency: 'USD', purchase_source: 'concert', is_signed: false, is_limited_edition: false, is_custom: false,
  notes: '', created_at: '2026-10-11T00:00:00Z', updated_at: '2026-10-11T00:00:00Z', images: [], show: null, artist: null,
}

test('a form with changes: Back asks, Back again keeps editing, and only Discard loses them', async (t) => {
  const make = async () => {
    const { EditMerchModal } = await component('components/EditMerchModal.tsx')
    const { FinancialPrivacyProvider } = await component('components/FinancialPrivacy.tsx')
    return function Host() {
      const [open, setOpen] = useState(false)
      return h(FinancialPrivacyProvider, null, h('div', null, h('button', { onClick: () => setOpen(true) }, 'Edit'), h(EditMerchModal, { open, onOpenChange: setOpen, item, onItemUpdated() {} })))
    }
  }
  await onPhone(t, make, async (view) => {
    const { doc, press, back, open, phone, path } = view
    const name = () => doc.getElementById([...doc.querySelectorAll('label')].find((label) => label.textContent.replace('*', '').trim() === 'Item name').htmlFor)
    await press('Edit')
    await back()
    assert.equal(open(), 0, 'unchanged: it closes at once')
    await press('Edit')
    await type(view, name(), 'Renamed Tee')
    for (let i = 0; i < 2; i += 1) {
      await back()
      assert.match(doc.body.textContent, /have not been saved/)
      assert.deepEqual([open(), phone.waiting()], [2, 1])
      await back()
      assert.deepEqual([open(), name().value], [1, 'Renamed Tee'], 'Back on the question keeps editing')
    }
    await back()
    await press('Discard')
    assert.deepEqual([open(), path(), phone.waiting()], [0, '/shows/one', 0])
  }, {}, { '/api/shows/past': json({ shows: [] }) })
})

test('a menu, a menu inside a dialog, the poster viewer and a note close with Back too', async (t) => {
  const make = async () => {
    const { Dialog, DialogContent, DialogDescription, DialogTitle } = await component('components/ui/dialog.tsx')
    const { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } = await component('components/ui/dropdown-menu.tsx')
    const { PosterViewer } = await component('components/PosterViewer.tsx')
    const { InfoPopover } = await component('components/home/ActivityInfo.tsx')
    return function Host() {
      const [menu, setMenu] = useState(false), [dialog, setDialog] = useState(false), [poster, setPoster] = useState(false)
      const list = h(DropdownMenu, { open: menu, onOpenChange: setMenu }, h(DropdownMenuTrigger, null, 'Actions'), h(DropdownMenuContent, null, h(DropdownMenuItem, null, 'Rename')))
      return h('div', null, h('button', { onClick: () => setMenu(true) }, 'Open menu'), h('button', { onClick: () => setDialog(true) }, 'Open dialog'), h('button', { onClick: () => setPoster(true) }, 'Open poster'),
        h(InfoPopover, { label: 'What is this?' }, 'Synthetic note.'), dialog ? null : list,
        h(Dialog, { open: dialog, onOpenChange: setDialog }, h(DialogContent, null, h(DialogTitle, null, 'Outer'), h(DialogDescription, null, 'Synthetic.'), h('button', { onClick: () => setMenu(true) }, 'Menu in it'), list)),
        h(PosterViewer, { open: poster, onOpenChange: setPoster, src: 'https://example.test/p.png', title: 'Synthetic' }))
    }
  }
  await onPhone(t, make, async ({ press, back, open, path, phone }) => {
    for (const opener of ['Open menu', 'Open poster', 'What is this?']) {
      await press(opener)
      assert.deepEqual([open(), phone.waiting()], [1, 1], opener)
      await back()
      assert.deepEqual([open(), phone.waiting(), path()], [0, 0, '/shows/one'], opener)
    }
    await press('Open dialog')
    await press('Menu in it')
    assert.equal(open(), 2)
    await back()
    assert.equal(open(), 1, 'the menu went, the dialog stayed')
    await back()
    assert.equal(open(), 0)
  })
})

test('an overlay that goes with its page lets go of Back', async (t) => {
  const make = async () => {
    const Two = await twoDialogs()
    return function Host() { const [gone, setGone] = useState(false); globalThis.leavePage = () => setGone(true); return gone ? h('p', null, 'Next page') : h(Two) }
  }
  await onPhone(t, make, async ({ press, phone, settle }) => {
    await press('Open outer')
    assert.equal(phone.waiting(), 1)
    await act(async () => globalThis.leavePage())
    await settle()
    delete globalThis.leavePage
    assert.equal(phone.waiting(), 0)
  })
})

test('nothing changes on a desktop, on an iPhone or in a browser without CloseWatcher', async (t) => {
  for (const [name, browser] of Object.entries({ desktop: { userAgent: DESKTOP }, iphone: { userAgent: IPHONE }, 'old Android browser': { closeWatcher: false } })) {
    await t.test(name, (t2) => onPhone(t2, twoDialogs, async ({ press, phone, open, doc, window, settle }) => {
      await press('Open outer')
      assert.equal(phone.made(), 0)
      const escape = new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      await act(async () => doc.activeElement.dispatchEvent(escape))
      await settle()
      assert.deepEqual([open(), escape.defaultPrevented], [0, true], 'Escape closes as before')
    }, browser))
  }
})

test('every file that draws a dialog or a menu of its own hands it to Back', () => {
  const files = ['app', 'components'].flatMap((folder) => readdirSync(new URL(`${folder}/`, root), { recursive: true }).filter((file) => file.endsWith('.tsx')).map((file) => `${folder}/${file}`))
  const own = files.filter((file) => /Primitive\.Content\b/.test(readFileSync(new URL(file, root), 'utf8')) && /from ["']@radix-ui\/react-(?:dialog|alert-dialog|dropdown-menu|popover)["']/.test(readFileSync(new URL(file, root), 'utf8')))
  assert.deepEqual(own.filter((file) => !readFileSync(new URL(file, root), 'utf8').includes('closesWithBack')), [])
  assert.ok(own.length >= 3)
})

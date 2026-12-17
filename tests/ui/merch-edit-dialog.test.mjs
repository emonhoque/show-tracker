// Edit Merch dialog behaviour: prefill, the unsaved-changes guard, image removal and the stale-free save call.
// Rendered with the shared jsdom harness (tests/helpers/ui/route-harness.mjs): real component, stubbed fetch, no network.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { root, json, mount, type } from '../helpers/ui/route-harness.mjs'

const item = {
  id: '50000000-0000-4000-8000-000000000001',
  user_id: 'fixture-member',
  artist_name: 'Synth Act',
  artist_id: '40000000-0000-4000-8000-000000000077',
  show_id: '10000000-0000-4000-8000-000000000099',
  name: 'Tour Tee',
  category: 'shirt',
  variant: 'Large',
  quantity: 2,
  condition: 'new',
  purchase_date: '2026-10-10',
  purchase_price_minor: 3500,
  currency: 'USD',
  purchase_source: 'concert',
  is_signed: true,
  is_limited_edition: false,
  is_custom: false,
  notes: 'Front row',
  created_at: '2026-10-11T00:00:00Z',
  updated_at: '2026-10-11T00:00:00Z',
  images: [
    { id: 'i1', merch_item_id: 'm', image_url: 'https://blob.example/merch/one.png', display_order: 0, created_at: '2026-10-11T00:00:00Z' },
    { id: 'i2', merch_item_id: 'm', image_url: 'https://blob.example/merch/two.png', display_order: 1, created_at: '2026-10-11T00:00:00Z' },
  ],
  show: { id: '10000000-0000-4000-8000-000000000099', title: 'Draft Show', date_time: '2026-10-10T23:00:00Z', venue: 'The Hall' },
  artist: { id: '40000000-0000-4000-8000-000000000077', artist_name: 'Synth Act', image_url: null },
}

async function mountEdit(t, { puts, failSave = false, onItemUpdated = () => {} }, run) {
  // Imported inside the mount: Radix reads the document when it loads, so the jsdom globals must exist first.
  const loadHost = async () => {
    const { EditMerchModal } = await import(new URL('components/EditMerchModal.tsx', root).href)
    const { FinancialPrivacyProvider } = await import(new URL('components/FinancialPrivacy.tsx', root).href)
    const { useState } = await import('react')
    const Host = () => {
      const [open, setOpen] = useState(false)
      return createElement(FinancialPrivacyProvider, null, createElement('div', null,
        createElement('button', { type: 'button', onClick: () => setOpen(true) }, 'Open edit merch'),
        createElement(EditMerchModal, {
          open,
          onOpenChange: setOpen,
          item,
          onItemUpdated,
        })))
    }
    return { default: Host }
  }
  await mount(t, loadHost, {
    '/api/shows/past': json({ shows: [] }),
    [`/api/merch/${item.id}`]: (init) => {
      puts.push(JSON.parse(init.body))
      return failSave ? json({ error: 'Could not update item' }, 500) : json({ id: item.id })
    },
  }, async (view) => {
    const doc = view.window.document
    const buttonNamed = (label) => [...doc.querySelectorAll('button')].find((b) => b.textContent.trim() === label || b.getAttribute('aria-label') === label)
    const click = async (label) => {
      const button = buttonNamed(label)
      assert.ok(button, `missing button ${label}`)
      await act(async () => button.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })))
      await view.settle()
    }
    const inputByLabel = (label) => {
      const lbl = [...doc.querySelectorAll('label')].find((l) => l.textContent.replace('*', '').trim() === label)
      assert.ok(lbl, `missing label ${label}`)
      return doc.getElementById(lbl.htmlFor)
    }
    const dialogs = () => doc.querySelectorAll('[role="dialog"]').length
    const submit = async () => {
      const form = doc.querySelector('[role="dialog"] form')
      await act(async () => form.dispatchEvent(new view.window.Event('submit', { bubbles: true, cancelable: true })))
      await view.settle()
    }
    await click('Open edit merch')
    await run({ view, doc, click, inputByLabel, dialogs, submit, buttonNamed })
    // Close what the test left open so Radix's focus-return timer is spent before the jsdom globals go.
    if (dialogs() > 0) await click('Cancel')
    if (buttonNamed('Discard')) await click('Discard')
    await view.settle()
  })
}

test('Edit Merch opens prefilled from the item with its existing images', async (t) => {
  await mountEdit(t, { puts: [] }, async ({ doc, inputByLabel }) => {
    assert.equal(inputByLabel('Item name').value, 'Tour Tee')
    assert.equal(inputByLabel('Variant').value, 'Large')
    assert.equal(inputByLabel('Quantity').value, '2')
    assert.ok(doc.querySelector('[role="img"][aria-label="Price hidden"]'), 'the price stays concealed until revealed')
    assert.equal(doc.querySelectorAll('input[inputmode="decimal"]').length, 0)
    assert.equal(inputByLabel('Notes').value, 'Front row')
    assert.match(doc.body.textContent, /Synth Act/)
    assert.match(doc.body.textContent, /Draft Show/, 'the linked show shows even when it is not in the going list')
    assert.match(doc.body.textContent, /Images \(2\/5\)/)
    assert.equal(doc.querySelectorAll('[role="dialog"] img[alt^="Image "]').length, 2)
    assert.ok([...doc.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Save changes'))
  })
})

test('Edit Merch closes an unchanged item at once, and a changed one only after the discard prompt', async (t) => {
  await mountEdit(t, { puts: [] }, async ({ doc, click, inputByLabel, dialogs, view }) => {
    await click('Cancel')
    assert.equal(dialogs(), 0, 'unchanged item closes without prompting')

    await click('Open edit merch')
    await type(view, inputByLabel('Item name'), 'Renamed Tee')
    await click('Cancel')
    assert.match(doc.body.textContent, /Your changes to this item have not been saved\./)
    await click('Keep editing')
    assert.equal(inputByLabel('Item name').value, 'Renamed Tee', 'Keep editing retains the edit')

    await type(view, inputByLabel('Item name'), 'Tour Tee')
    await click('Cancel')
    assert.equal(dialogs(), 0, 'reverting the edit is not a change')

    await click('Open edit merch')
    await type(view, inputByLabel('Item name'), 'Temp')
    await click('Cancel')
    await click('Discard')
    assert.equal(dialogs(), 0)
    await click('Open edit merch')
    assert.equal(inputByLabel('Item name').value, 'Tour Tee', 'a discarded edit does not return')
  })
})

test('Edit Merch counts a removed image as a change and saves only the images that remain', async (t) => {
  const puts = []
  let updated = 0
  await mountEdit(t, { puts, onItemUpdated: () => { updated += 1 } }, async ({ doc, click, dialogs, submit }) => {
    await click('Remove image 1')
    assert.match(doc.body.textContent, /Images \(1\/5\)/)
    await click('Cancel')
    assert.match(doc.body.textContent, /Your changes to this item have not been saved\./, 'removing an image is unsaved work')
    await click('Keep editing')
    await submit()
    assert.equal(puts.length, 1)
    assert.deepEqual(puts[0].image_urls, ['https://blob.example/merch/two.png'])
    assert.equal(puts[0].name, 'Tour Tee')
    assert.equal(puts[0].artist_id, item.artist_id)
    assert.equal(puts[0].show_id, item.show_id)
    assert.equal(puts[0].quantity, '2')
    assert.equal(puts[0].purchase_price, '35', 'a concealed price is saved unchanged')
    assert.equal(puts[0].is_signed, true)
    assert.equal(updated, 1)
    assert.equal(dialogs(), 0, 'a saved item closes the dialog')
  })
})

test('Edit Merch validates before it saves, and keeps the dialog open with the error when the save fails', async (t) => {
  const puts = []
  await mountEdit(t, { puts, failSave: true }, async ({ doc, click, inputByLabel, dialogs, submit, view }) => {
    await click('Reveal to edit')
    assert.equal(inputByLabel('Price').value, '35')
    await type(view, inputByLabel('Price'), 'abc')
    await submit()
    assert.equal(puts.length, 0, 'an invalid price is not sent')
    assert.match(doc.querySelector('[data-slot="dialog-footer"] [role="alert"]').textContent, /valid price/i)

    await type(view, inputByLabel('Price'), '40.00')
    await submit()
    assert.equal(puts.length, 1)
    assert.equal(puts[0].purchase_price, '40.00')
    assert.match(doc.querySelector('[data-slot="dialog-footer"] [role="alert"]').textContent, /Could not update item/)
    assert.equal(dialogs(), 1)
    assert.equal(inputByLabel('Price').value, '40.00', 'the edit survives a failed save')
  })
})

test('Edit Merch previews a picked image beside the saved ones, refuses an unsupported file, and counts a new image as a change', async (t) => {
  await mountEdit(t, { puts: [] }, async ({ doc, click, view }) => {
    URL.createObjectURL = () => 'blob:fixture-preview'
    URL.revokeObjectURL = () => {}
    const picker = doc.querySelector('[role="dialog"] input[type="file"]')
    const pick = async (...files) => {
      Object.defineProperty(picker, 'files', { value: files, configurable: true })
      await act(async () => picker.dispatchEvent(new view.window.Event('change', { bubbles: true })))
      await view.settle()
    }
    await pick({ name: 'notes.txt', type: 'text/plain', size: 10 })
    assert.match(doc.querySelector('[data-slot="dialog-footer"] [role="alert"]').textContent, /JPEG|PNG|WebP|supported|type/i)
    assert.match(doc.body.textContent, /Images \(2\/5\)/, 'a refused file is not added')

    await pick({ name: 'back.png', type: 'image/png', size: 2048 })
    assert.match(doc.body.textContent, /Images \(3\/5\)/)
    assert.ok(doc.querySelector('[role="dialog"] img[alt="New 1"]'), 'the new image previews beside the saved ones')
    await click('Cancel')
    assert.match(doc.body.textContent, /Your changes to this item have not been saved\./)
    await click('Keep editing')
    await click('Remove new image 1')
    assert.match(doc.body.textContent, /Images \(2\/5\)/)
  })
})

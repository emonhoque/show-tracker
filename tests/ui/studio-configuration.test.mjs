// Administration, Studio (V2.3.6): one page for the photo store of the Journal cards, its limits and the deletion of photos. Who has Studio is named with
// the way to Access Management; there is no switch here. And what Studio offers while an administrator has a part of it off. Synthetic data only.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { json, mount, root, type } from '../helpers/ui/route-harness.mjs'

const at = (path) => import(new URL(path, root).href)
const store = (more = {}) => ({ member_mb: 250, store_mb: 1000, notice_percent: 80, stop_percent: 95, used: 200 * 1048576, state: 'free',
  tidying: { waiting_files: 2, waiting_bytes: 1048576, late_files: 0, last_run: '2027-01-10T10:00:00Z', last_deleted: 3, last_failures: 0, stray_files: 0 }, ...more })

test('one page: who has Studio with the way to change it, the storage, the limits and the deleted photos, and no switch', async (t) => {
  const sent = []
  const answer = (init) => { if (init?.method !== 'PATCH') return json({ available: { audience: 'selected', selected: 2 }, store: store() }); sent.push(JSON.parse(init.body)); return json({ store: store(sent.at(-1)) }) }
  await mount(t, async () => { const { StudioAdmin } = await at('components/admin/StudioAdmin.tsx'); return { default: () => createElement(StudioAdmin) } }, { '/api/admin/journal': answer }, async (view) => {
    await view.settle()
    assert.match(view.text(), /Availability2 selected members/)
    assert.ok(view.container.querySelector('a[href="/profile/settings/admin/access?feature=studio"]'))
    assert.match(view.text(), /200 MB of 1,000 MB used/)
    assert.match(view.text(), /Photo cleanupWaiting to be deleted2 files, 1 MB/)
    assert.equal(view.container.querySelectorAll('[role="switch"], input[type="radio"]').length, 0)
    await type(view, view.container.querySelector('input'), '300')
    await act(async () => [...view.container.querySelectorAll('button')].find((one) => one.textContent === 'Save limits').click()); await view.settle()
    assert.deepEqual(sent, [{ member_mb: 300, store_mb: 1000 }])
  })
})

const facts = (n) => ({ showName: `Night ${n}`, day: `2026-0${n}-01`, artists: ['Fen'], venue: 'Hall', city: 'Boston', no: n, visit: 1 })
const answers = { shows: [1, 2].map((n) => ({ showId: `s${n}`, facts: facts(n), posterUrl: null })), stubs: [], festivals: [], wanted: [] }

test('what is off is in no filter, not in "New" and not among the shows; an address to it shows everything there is', async (t) => {
  for (const [has, chips, makes, words, nights] of [
    [{ journal: false, stubs: true, festivals: true }, 'Everything,Ticket stubs,Festivals', 'Ticket stub,Dream festival', /A ticket stub or a festival that exists only here\./, 2],
    [{ journal: false, stubs: true, festivals: false }, 'Everything,Ticket stubs', 'Ticket stub', /A ticket stub\. Only you can see them\./, 2],
    [{ journal: false, stubs: false, festivals: true }, 'Everything,Festivals', 'Dream festival', /A festival that exists only here\. Only you can see them\./, 0],
  ]) {
    const load = async () => {
      const [{ StudioFront }, { StudioHostProvider }, { StudioStore }, { JournalHostProvider }] = await Promise.all(['components/studio/StudioFront.tsx', 'components/studio/StudioHost.tsx', 'lib/studio/store.ts', 'components/journal/JournalHost.tsx'].map(at))
      const host = { store: new StudioStore({ studio: async () => answers }), ...has, go: () => {}, named: () => {} }
      return { default: () => createElement(JournalHostProvider, { value: { member: 'm', api: {}, go: () => {} } }, createElement(StudioHostProvider, { value: host }, createElement(StudioFront, { shown: !has.stubs ? 'stubs' : !has.festivals ? 'festivals' : 'journal', onShow: () => {} }))) }
    }
    await mount(t, load, {}, async (view) => {
      await view.settle()
      const document = view.window.document
      assert.equal([...document.querySelectorAll('.st-kinds button')].map((one) => one.textContent).join(), chips)
      assert.match(view.text(), words)
      assert.equal(document.querySelectorAll('.jg-nights li').length, nights)
      await act(async () => [...document.querySelectorAll('button')].find((one) => one.textContent === 'New').click()); await view.settle()
      assert.equal([...document.querySelectorAll('.st-make b')].map((one) => one.textContent).join(), makes)
    })
  }
})

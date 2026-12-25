// V2.2 WS-F (FT-0174, D-06): the festival's information and its color, rendered in the shared jsdom harness. Members read announcements
// first and the rest grouped by kind, written out, with plain-text details and an https link that opens elsewhere; the saved copy says
// when it was saved and, once old during the festival, that it may be out of date. An administrator edits every entry from one dialog and
// chooses the festival's color from another. Synthetic data only.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { root, json, mount } from '../helpers/ui/route-harness.mjs'

const info = [
  { id: 'a1', kind: 'announcement', title: 'Gates open early', body: 'Doors at noon.', url: null, sort_order: 0, created_at: '2027-06-02T10:00:00Z' },
  { id: 'm1', kind: 'map', title: 'Grounds map', body: 'Both stages.', url: 'https://example.com/map', sort_order: 0, created_at: '2027-06-01T10:00:00Z' },
  { id: 'p1', kind: 'policy', title: 'Bags', body: 'Clear bags only.', url: 'javascript:alert(1)', sort_order: 0, created_at: '2027-06-01T10:00:00Z' },
]

async function mountPart(t, file, part, props, routes, run) {
  const load = async () => {
    const parts = await import(new URL(`components/companion/${file}.tsx`, root).href)
    return { default: () => createElement(parts[part], props) }
  }
  await mount(t, load, routes, async (view) => {
    const doc = view.window.document
    const click = async (el) => { await act(async () => el.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true }))); await view.settle() }
    const button = (label) => [...doc.querySelectorAll('button')].find((b) => b.textContent.replace(/\s+/g, ' ').trim() === label)
    const type = async (el, value) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(view.window.HTMLInputElement.prototype, 'value').set.call(el, value)
        el.dispatchEvent(new view.window.Event('input', { bubbles: true }))
      })
    }
    await run({ view, doc, click, button, type })
  })
}
const text = (doc) => doc.body.textContent.replace(/\s+/g, ' ')
const now = new Date('2027-06-05T12:00:00Z')

test('announcements stand on their own with the day they were posted; with none there is no section', async (t) => {
  await mountPart(t, 'FestivalInfo', 'FestivalAnnouncements', { info, now }, {}, async ({ doc }) => {
    assert.match(text(doc), /Announcement.*Gates open early.*Doors at noon\..*Posted Jun 2/)
    assert.doesNotMatch(text(doc), /Grounds map/)
  })
  await mountPart(t, 'FestivalInfo', 'FestivalAnnouncements', { info: info.slice(1), now }, {}, async ({ doc }) => assert.equal(doc.querySelector('section'), null))
})

test('the guide writes out every kind that has entries, and only an https address becomes a link', async (t) => {
  await mountPart(t, 'FestivalInfo', 'FestivalGuide', { info }, {}, async ({ doc }) => {
    assert.deepEqual([...doc.querySelectorAll('h3')].map((h) => h.textContent), ['Maps', 'Policies'])
    assert.match(text(doc), /Both stages\..*Clear bags only\./, 'the text is readable without opening anything')
    const links = [...doc.querySelectorAll('a')]
    assert.deepEqual(links.map((a) => a.getAttribute('href')), ['https://example.com/map'])
    assert.match(links[0].getAttribute('rel'), /noopener/)
    assert.equal(doc.querySelectorAll('button').length, 0, 'a member has no editing controls')
  })
})

test('a long entry is cut to a few lines with a button for the rest', async (t) => {
  const long = [{ ...info[2], body: 'Bring as little as you can. '.repeat(20) }]
  await mountPart(t, 'FestivalInfo', 'FestivalGuide', { info: long }, {}, async ({ doc, click, button }) => {
    const body = doc.querySelector('.companion-info-text')
    assert.ok(body.hasAttribute('data-clamped'))
    await click(button('Read more'))
    assert.equal(body.hasAttribute('data-clamped'), false)
    assert.equal(button('Show less').getAttribute('aria-expanded'), 'true')
  })
})

test('a saved copy says when it was saved, and once old during the festival, that it may be out of date', async (t) => {
  await mountPart(t, 'FestivalInfo', 'FestivalSavedNote', { savedAt: new Date(Date.now() - 3_600_000).toISOString(), stale: false }, {}, async ({ doc }) => {
    assert.match(text(doc), /Saved .* It is the copy on this device/)
  })
  await mountPart(t, 'FestivalInfo', 'FestivalSavedNote', { savedAt: new Date(Date.now() - 86_400_000).toISOString(), stale: true }, {}, async ({ doc }) => {
    assert.match(text(doc), /may be out of date/)
  })
})

test('one dialog lists every kind; adding checks the https rule before sending, then returns to the list', async (t) => {
  const posts = []
  let changed = 0
  await mountPart(t, 'FestivalInfo', 'FestivalInfoDialog', { festivalId: 'f1', info, onClose: () => {}, onChanged: () => { changed++ } },
    { '/api/series/f1/festival/info': (init) => { posts.push(JSON.parse(init.body)); return json({ id: 'n1' }, 201) } }, async ({ doc, click, button, type }) => {
      const dialog = () => doc.querySelector('[role="dialog"]')
      assert.match(dialog().textContent, /Facilities/, 'a kind with nothing in it can be filled')
      await click(button('Add facility'))
      const fields = dialog().querySelectorAll('input')
      await type(fields[0], 'Water refills')
      await type(fields[1], 'http://example.com')
      await click(button('Save'))
      assert.match(dialog().textContent, /starts with https/)
      assert.equal(posts.length, 0, 'nothing is sent for a link that is not https')
      await type(fields[1], 'https://example.com/water')
      await click(button('Save'))
      assert.deepEqual(posts, [{ kind: 'facility', title: 'Water refills', body: null, url: 'https://example.com/water' }])
      assert.equal(changed, 1)
      assert.ok(button('Edit Grounds map'), 'the list is shown again')
    })
})

test('the festival color: a swatch, a typed code or the poster; a bad code is refused before sending', async (t) => {
  const sent = []
  let saved = 0
  const props = { festivalId: 'f1', name: 'Spring Bloom', accent: '#2f9e6f', poster: null, onClose: () => {}, onSaved: () => { saved++ } }
  await mountPart(t, 'FestivalColorDialog', 'FestivalColorDialog', props,
    { '/api/series/f1/festival/branding': (init) => { sent.push(JSON.parse(init.body)); return json({ accent: null }) } }, async ({ doc, click, button, type }) => {
      const code = doc.querySelector('input[aria-label="Color code"]')
      assert.equal(code.value, '#2f9e6f')
      assert.equal(doc.querySelector('input[name="festival-color"]:checked').value, '#2f9e6f')
      await type(code, 'pink')
      await click(button('Save'))
      assert.match(text(doc), /Use a color code like/)
      assert.equal(sent.length, 0)
      await click(doc.querySelector('input[value="#7c4ddb"]'))
      await click(button('Save'))
      await click(doc.querySelector('input[value="poster"]') ?? [...doc.querySelectorAll('label')].find((l) => /From the poster/.test(l.textContent)).querySelector('input'))
      await click(button('Save'))
      assert.deepEqual(sent, [{ accent: '#7c4ddb' }, { accent: null }])
      assert.equal(saved, 2)
    })
})

test('a typed entry is not dropped without a question: Back returns to the list only after Discard', async (t) => {
  await mountPart(t, 'FestivalInfo', 'FestivalInfoDialog', { festivalId: 'f1', info, onClose: () => {}, onChanged: () => {} }, {}, async ({ doc, click, button, type }) => {
    await click(button('Add facility'))
    await click(button('Back'))
    assert.ok(button('Add facility'), 'nothing typed, nothing asked')
    await click(button('Add facility'))
    await type(doc.querySelector('[role="dialog"] input'), 'Water refills')
    await click(button('Back'))
    assert.match(text(doc), /Discard changes\?/)
    await click(button('Discard'))
    assert.ok(button('Add facility'), 'the list again')
  })
})

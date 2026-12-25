// V2.2 WS-E (FT-0075): rebuilding a concert history. The page lists the past shows the member has not answered (the Past tab's
// full-history search, rsvp=none), ticks mark many at once through the batch route, the marked ones move to "Marked just now"
// with Undo, and a refused show stays ticked with a message. Rendered with the shared jsdom harness: real page, stubbed fetch.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act } from 'react'
import { json, mount, failure, page, listShow } from '../helpers/ui/route-harness.mjs'

const A = '60000000-0000-4000-8000-00000000000a'
const B = '60000000-0000-4000-8000-00000000000b'
const C = '60000000-0000-4000-8000-00000000000c'
const past = (id, title, extra = {}) => ({ ...listShow(id, title, '10', { show_artists: [] }), date_time: '2020-03-0' + (id.endsWith('a') ? 1 : id.endsWith('b') ? 2 : 3) + 'T01:00:00Z', ...extra })
const list = (shows, extra = {}) => json({ shows, pagination: { page: 1, limit: 40, total: shows.length, totalPages: 1, hasNext: false, hasPrev: false, ...extra } })
const tick = async (view, title) => {
  const box = view.container.querySelector(`input[type="checkbox"][aria-label="I went to ${title}"]`)
  assert.ok(box, 'a checkbox for ' + title)
  await act(async () => { box.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true, cancelable: true })) })
}

test('History: lists only unmarked past shows, marks the ticked ones together, and moves them to "Marked just now" with Undo', async (t) => {
  const asked = []
  const sent = []
  const routes = {
    '/api/shows/past': (_init, url) => { asked.push(Object.fromEntries(url.searchParams)); return list([past(A, 'First Gig'), past(B, 'Second Gig', { show_artists: [{ artist: 'One' }, { artist: 'Two' }] }), past(C, 'Third Gig')]) },
    '/api/rsvp/batch': (init) => { const body = JSON.parse(init.body); sent.push(body); return json({ results: body.show_ids.map((show_id) => ({ show_id, ok: true })) }) },
    '/api/rsvp/remove': (init) => { sent.push(['remove', JSON.parse(init.body).show_id]); return json({ ok: true }) },
  }
  await mount(t, page('app/shows/history/page.tsx'), routes, async (view) => {
    assert.equal(asked[0].rsvp, 'none', 'only shows with no answer')
    assert.equal(asked[0].sort, 'latest')
    assert.match(view.text(), /3 past shows not marked yet/)
    assert.ok(!view.has('.history-bar'), 'no bar until something is ticked')
    await tick(view, 'First Gig')
    await tick(view, 'Second Gig')
    assert.match(view.text(), /2 shows ticked/)
    await view.click('Mark 2 as went')
    assert.deepEqual(sent[0], { show_ids: [A, B], status: 'going' })
    assert.match(view.text(), /1 past show not marked yet/)
    assert.match(view.text(), /Marked just now/)
    assert.ok(!view.has('.history-bar'), 'the ticks are gone with the shows')
    assert.ok([...view.container.querySelectorAll('button')].some((b) => b.textContent.includes('Artists Seen')), 'a show with a lineup offers the artist step')
    assert.equal([...view.container.querySelectorAll('button')].filter((b) => b.textContent.includes('Artists Seen')).length, 1, 'only the show with more than one artist')
    asked.length = 0
    await view.click('Undo Went for First Gig')
    assert.deepEqual(sent[1], ['remove', A])
    assert.equal(asked.length, 0, 'the show is back at its date without reading the list again, so the member stays where they are')
    assert.deepEqual([...view.container.querySelectorAll('.history-row-link .history-row-title')].map((title) => title.textContent), ['Third Gig', 'First Gig'])
    assert.match(view.text(), /2 past shows not marked yet/)
    assert.equal(view.window.document.activeElement.getAttribute('aria-label'), 'Undo Went for Second Gig', 'the keyboard goes to the Undo that is left')
  })
})

test('History: a show the server refuses stays ticked with a message, and the others are marked', async (t) => {
  const routes = {
    '/api/shows/past': list([past(A, 'First Gig'), past(B, 'Second Gig')]),
    '/api/rsvp/batch': json({ results: [{ show_id: A, ok: true }, { show_id: B, ok: false, error: 'failed' }] }),
  }
  await mount(t, page('app/shows/history/page.tsx'), routes, async (view) => {
    await tick(view, 'First Gig'); await tick(view, 'Second Gig')
    await view.click('Mark 2 as went')
    assert.match(view.container.querySelector('[role="alert"]')?.textContent ?? '', /1 show could not be marked/)
    assert.match(view.text(), /1 show ticked/, 'the refused one is still ticked')
    assert.match(view.text(), /Marked just now/)
  })
})

test('History: the search waits for a pause and asks the server from the first page; a failed load offers Try again; an empty list says so', async (t) => {
  const asked = []
  let working = false
  await mount(t, page('app/shows/history/page.tsx'), { '/api/shows/past': (_init, url) => { asked.push(Object.fromEntries(url.searchParams)); return working ? list([]) : failure() } }, async (view) => {
    assert.match(view.container.textContent, /Could not load past shows/)
    working = true
    await view.click('Try again')
    assert.match(view.text(), /Nothing left to mark/)
    const input = view.container.querySelector('input[type="search"]')
    await act(async () => {
      Object.getOwnPropertyDescriptor(view.window.HTMLInputElement.prototype, 'value').set.call(input, ' needle ')
      input.dispatchEvent(new view.window.Event('input', { bubbles: true }))
    })
    const before = asked.length
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 450)) })
    await view.settle()
    assert.equal(asked.length, before + 1)
    assert.equal(asked.at(-1).search, 'needle')
    assert.equal(asked.at(-1).page, '1')
    assert.match(view.text(), /No unmarked show matches/)
  })
})

test('History (WS-R, acceptance 6): each show opens its own page apart from its tick, shows who went from the list itself, and keeps the ticks when the page is left and reopened', async (t) => {
  let requests = 0
  const going = [{ userId: 'u1', displayName: 'Pat Doe', avatarUrl: null, username: 'pat' }]
  const routes = {
    '/api/shows/past': () => { requests += 1; return list([past(A, 'First Gig', { rsvps: { going, maybe: [{ userId: 'u2', displayName: 'Maybe Person', avatarUrl: null }], not_going: [] } }), past(B, 'Second Gig')]) },
  }
  await mount(t, page('app/shows/history/page.tsx'), routes, async (view) => {
    const link = [...view.container.querySelectorAll('a')].find((anchor) => anchor.textContent.includes('First Gig'))
    assert.equal(link?.getAttribute('href'), `/shows/${A}`, 'the title opens the show')
    assert.equal(link.closest('label'), null, 'opening a show is not the same control as ticking it')
    assert.match(view.text(), /Pat Doe/, 'who went, from the list response')
    assert.doesNotMatch(view.text(), /Maybe Person/, 'only the Going group is shown')
    assert.equal(requests, 1, 'no per-show request for the attendance')
    await tick(view, 'Second Gig')
    assert.deepEqual(JSON.parse(view.window.sessionStorage.getItem('show-tracker-history-ticks')), [B], 'the tick is kept for the return from a show')
  })
})

test('History: marking and then loading more skips nothing, and marking everything listed brings the next shows instead of "Nothing left"', async (t) => {
  // Fifty unanswered shows on a server that pages by offset over what is still unanswered, as the real one does.
  const id = (n) => '60000000-0000-4000-8000-0000000001' + String(n).padStart(2, '0')
  let open = Array.from({ length: 50 }, (_, n) => past(id(n), 'Gig ' + String(n).padStart(2, '0')))
  const routes = {
    '/api/shows/past': (_init, url) => {
      const number = Number(url.searchParams.get('page')), limit = Number(url.searchParams.get('limit'))
      return list(open.slice((number - 1) * limit, number * limit), { page: number, total: open.length, hasNext: number * limit < open.length })
    },
    '/api/rsvp/batch': (init) => { const ids = JSON.parse(init.body).show_ids; open = open.filter((show) => !ids.includes(show.id)); return json({ results: ids.map((show_id) => ({ show_id, ok: true })) }) },
  }
  const listed = (view) => [...view.container.querySelectorAll('input[type="checkbox"][aria-label^="I went to"]')].map((box) => box.getAttribute('aria-label').slice(10))
  await mount(t, page('app/shows/history/page.tsx'), routes, async (view) => {
    for (let n = 0; n < 5; n++) await tick(view, 'Gig 0' + n)
    await view.click('Mark 5 as went')
    await view.click('Load more')
    assert.deepEqual(listed(view), open.map((show) => show.title), 'every show still unanswered is listed once')
  })
  open = Array.from({ length: 50 }, (_, n) => past(id(n), 'Gig ' + String(n).padStart(2, '0')))
  await mount(t, page('app/shows/history/page.tsx'), routes, async (view) => {
    await view.click('Tick the first 40 shown')
    await view.click('Mark 40 as went')
    assert.doesNotMatch(view.text(), /Nothing left to mark/)
    assert.equal(listed(view).length, 10)
  })
})

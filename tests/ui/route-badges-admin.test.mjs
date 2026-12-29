// Secret badge administration: the four dialogs (create, edit, revoke, reactivate) reached through the catalog page.
// Rendered with the shared jsdom harness (tests/helpers/ui/route-harness.mjs): real page, stubbed fetch, no network.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act } from 'react'
import { json, mount, adminPage, adminProfile, delegateProfile, type } from '../helpers/ui/route-harness.mjs'

const PAGE = 'app/profile/badges/admin/BadgesAdmin.tsx'
const badgesPage = (props = { mayRevoke: true }) => adminPage(PAGE, undefined, props)
const definition = (id, name, extra = {}) => ({
  id, key: `key-${id}`, spotify_id: `spotify-${id}`, name, description: `Saw ${name} live`, image_url: null, scope: 'lifetime',
  created_at: '2027-01-01T00:00:00Z', archived_at: null, revoked_at: null, revoked_reason: null, locked: false, awards: 0, members: 0, ...extra,
})
const open = definition('d1', 'Lantern Award')
const earned = definition('d2', 'Harbour Award', { locked: true, awards: 5, members: 3 })
const revoked = definition('d3', 'Meadow Award', { locked: true, archived_at: '2027-02-01T00:00:00Z', revoked_at: '2027-02-01T00:00:00Z', revoked_reason: 'Wrong artist' })
const base = { '/api/profile': json(adminProfile) }

const doc = (view) => view.window.document
const dialog = (view) => [...doc(view).querySelectorAll('[role="dialog"]')].at(-1)
const button = (root, label) => [...root.querySelectorAll('button')].find((node) => node.textContent.trim() === label || node.getAttribute('aria-label') === label)
const press = async (view, element) => {
  assert.ok(element, 'the control exists')
  await act(async () => { element.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true, cancelable: true })) })
  await view.settle()
}
const submit = async (view, form) => {
  await act(async () => { form.dispatchEvent(new view.window.Event('submit', { bubbles: true, cancelable: true })) })
  await view.settle()
}
async function menuItem(view, rowName, label) {
  const trigger = view.container.querySelector(`[aria-label="More actions for ${rowName}"]`)
  await act(async () => { trigger.dispatchEvent(new view.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })) })
  await view.settle()
  const item = [...doc(view).querySelectorAll('[role="menuitem"]')].find((node) => node.textContent.trim() === label)
  assert.ok(item, `a "${label}" menu item`)
  return item
}
const fillIn = async (view, root, label, value) => {
  const field = [...root.querySelectorAll('label')].find((node) => node.textContent.includes(label))
  assert.ok(field, `a field labelled ${label}`)
  await type(view, root.querySelector(`[id="${field.getAttribute("for")}"]`), value)
}
const toasts = () => globalThis.routeStatesToasts ?? []

test('Create badge dialog: finds the artist on Spotify, names the badge from it and creates it', async (t) => {
  const posted = []
  let searched = []
  const routes = {
    ...base,
    '/api/badges/admin': (init) => {
      if (init?.method === 'POST') { posted.push(JSON.parse(init.body)); return json({ ok: true }) }
      return json({ definitions: [open] })
    },
    '/api/artists/search': (_init, url) => {
      searched.push(url.searchParams.get('q'))
      return json({ artists: url.searchParams.get('q') === 'nobody' ? [] : [{ id: 'sp-new', name: 'Quiet Harbour', images: [{ url: 'https://i.example/big.jpg', height: 640, width: 640 }, { url: 'https://i.example/small.jpg', height: 64, width: 64 }] }] })
    },
  }
  await mount(t, badgesPage(), routes, async (view) => {
    await press(view, button(view.container, 'Create badge'))
    let root = dialog(view)
    assert.match(root.textContent, /Create a secret badge/)
    assert.match(root.textContent, /Find the artist on Spotify to start a badge/)
    await fillIn(view, root, 'Search artists on Spotify', 'nobody')
    await submit(view, root.querySelector('form'))
    assert.match(root.textContent, /No artists found/)

    await fillIn(view, root, 'Search artists on Spotify', 'quiet')
    await submit(view, root.querySelector('form'))
    assert.deepEqual(searched, ['nobody', 'quiet'])
    await press(view, button(root.querySelector('[aria-label="Spotify results"]'), 'Quiet Harbour'))
    root = dialog(view)
    assert.match(root.textContent, /Name the badge and choose how often it can unlock/)
    assert.equal(root.querySelector('input[name="name"]').value, 'Quiet Harbour Award')
    assert.equal(root.querySelector('textarea[name="description"]').value, 'Saw Quiet Harbour live')
    await type(view, root.querySelector('input[name="name"]'), '  Harbour Hero ')
    await act(async () => {
      const scope = root.querySelector('select[name="scope"]')
      Object.getOwnPropertyDescriptor(view.window.HTMLSelectElement.prototype, 'value').set.call(scope, 'year')
      scope.dispatchEvent(new view.window.Event('change', { bubbles: true }))
    })
    const before = view.requests.filter((request) => request === '/api/badges/admin').length
    await submit(view, root.querySelector('form'))
    assert.deepEqual(posted, [{ spotify_id: 'sp-new', image_url: 'https://i.example/big.jpg', name: 'Harbour Hero', description: 'Saw Quiet Harbour live', scope: 'year' }])
    assert.equal(doc(view).querySelector('[role="dialog"]'), null, 'the dialog closed')
    assert.ok(toasts().some((toast) => toast.title === 'Badge created'))
    assert.ok(view.requests.filter((request) => request === '/api/badges/admin').length > before + 1, 'the catalog was read again')
  }, {}, 1440)
})

test('Create badge dialog: a failed search, a badge that already exists, a revoked one, and leaving with unsaved work', async (t) => {
  let mode = 'fail'
  const routes = {
    ...base,
    '/api/badges/admin': (init) => (init?.method === 'POST'
      ? json({ error: 'exists', existing: { id: 'd9', name: 'Racing Award', revoked: false } }, 409)
      : json({ definitions: [open, revoked] })),
    '/api/artists/search': () => (mode === 'fail' ? json({ error: 'down' }, 500)
      : json({ artists: [{ id: mode === 'revoked' ? revoked.spotify_id : 'sp-new', name: 'Quiet Harbour', images: [] }] })),
  }
  await mount(t, badgesPage(), routes, async (view) => {
    await press(view, button(view.container, 'Create badge'))
    let root = dialog(view)
    await fillIn(view, root, 'Search artists on Spotify', 'quiet')
    await submit(view, root.querySelector('form'))
    assert.match(root.textContent, /Could not search Spotify\. Try searching again\./)

    // The server names a badge another administrator made a moment ago.
    mode = 'ok'
    await submit(view, root.querySelector('form'))
    await press(view, button(root.querySelector('[aria-label="Spotify results"]'), 'Quiet Harbour'))
    root = dialog(view)
    await submit(view, root.querySelector('form'))
    assert.match(root.textContent, /Racing Award already exists for this artist\./)
    assert.equal(button(root, 'Create badge').disabled, true)

    // An artist whose badge is revoked is sent to Reactivate instead.
    await press(view, button(root, 'Change artist'))
    root = dialog(view)
    mode = 'revoked'
    await submit(view, root.querySelector('form'))
    await press(view, button(root.querySelector('[aria-label="Spotify results"]'), 'Quiet Harbour'))
    root = dialog(view)
    assert.match(root.textContent, /was revoked\. Reactivate it to let members earn it again/)
    await press(view, button(root, 'Reactivate “Meadow Award”'))
    assert.match(dialog(view).textContent, /Reactivate “Meadow Award”\?/, 'the Reactivate dialog replaced the Create dialog')
    await press(view, button(dialog(view), 'Cancel'))

    // Unsaved work asks before it is thrown away.
    await press(view, button(view.container, 'Create badge'))
    root = dialog(view)
    await fillIn(view, root, 'Search artists on Spotify', 'typed')
    await submit(view, root.querySelector('form'))
    await press(view, button(root.querySelector('[aria-label="Spotify results"]'), 'Quiet Harbour'))
    root = dialog(view)
    await press(view, button(root, 'Cancel'))
    assert.match(dialog(view).textContent, /Discard changes\?/)
    await press(view, button(dialog(view), 'Keep editing'))
    assert.match(dialog(view).textContent, /Create a secret badge/)
    await press(view, button(root, 'Cancel'))
    await press(view, button(dialog(view), 'Discard'))
    assert.equal(doc(view).querySelector('[role="dialog"]'), null)
  }, {}, 1440)
})

test('Edit badge dialog: saves the changes, keeps a locked unlock type out of the request, and shows what the server refuses', async (t) => {
  const patched = []
  let refuse = false
  const routes = {
    ...base,
    '/api/badges/admin': (init) => {
      if (init?.method === 'PATCH') { patched.push(JSON.parse(init.body)); return refuse ? json({ error: 'Name taken' }, 400) : json({ ok: true }) }
      return json({ definitions: [open, earned] })
    },
  }
  await mount(t, badgesPage(), routes, async (view) => {
    await press(view, button(view.container, 'Edit Lantern Award'))
    let root = dialog(view)
    assert.match(root.textContent, /Badge key key-d1 \(never changes\)/)
    assert.equal(root.querySelector('select[name="scope"]').disabled, false)
    await fillIn(view, root, 'Badge name', '  ')
    await submit(view, root.querySelector('form'))
    assert.match(root.textContent, /Enter a badge name and description\./)
    assert.deepEqual(patched, [], 'nothing is sent without a name')

    await fillIn(view, root, 'Badge name', ' Lantern Prize ')
    refuse = true
    await submit(view, root.querySelector('form'))
    assert.match(root.textContent, /Name taken/)
    refuse = false
    await submit(view, root.querySelector('form'))
    assert.deepEqual(patched.at(-1), { id: 'd1', name: 'Lantern Prize', description: 'Saw Lantern Award live', scope: 'lifetime' })
    assert.equal(doc(view).querySelector('[role="dialog"]'), null)
    assert.ok(toasts().some((toast) => toast.title === 'Badge updated'))

    await press(view, button(view.container, 'Edit Harbour Award'))
    root = dialog(view)
    assert.equal(root.querySelector('select[name="scope"]').disabled, true, 'an earned badge’s unlock type is locked')
    assert.match(root.textContent, /Artist and unlock type are locked because members have earned this badge\./)
    await submit(view, root.querySelector('form'))
    assert.equal('scope' in patched.at(-1), false, 'a locked unlock type is not sent')
  }, {}, 1440)
})

test('Revoke badge dialog: shows the current counts, needs a reason and the typed name, and re-checks when the counts moved', async (t) => {
  const posted = []
  let counts = { awards: 5, members: 3 }
  let stale = true
  let countFails = true
  const routes = {
    ...base,
    '/api/badges/admin': json({ definitions: [earned] }),
    '/api/badges/admin/revocation': (init, url) => {
      if (init?.method === 'POST') {
        posted.push(JSON.parse(init.body))
        if (stale) { stale = false; counts = { awards: 6, members: 4 }; return json({ stale: true, ...counts }, 409) }
        return json({ awards: 6, members: 4 })
      }
      assert.equal(url.searchParams.get('id'), 'd2')
      if (countFails) { countFails = false; return json({ error: 'down' }, 500) }
      return json(counts)
    },
  }
  await mount(t, badgesPage(), routes, async (view) => {
    await press(view, await menuItem(view, 'Harbour Award', 'Revoke from all members…'))
    let root = dialog(view)
    assert.match(root.textContent, /Revoke “Harbour Award” from every member\?/)
    assert.match(root.textContent, /Could not count the awards/, 'revoking needs the numbers, so a failed count is an error')
    await press(view, button(root, 'Try again'))
    assert.match(root.textContent, /Members affected3/)
    assert.match(root.textContent, /Award records removed5/)

    const revoke = () => button(root, 'Revoke badge')
    assert.equal(revoke().disabled, true)
    await fillIn(view, root, 'Reason', 'ab')
    await fillIn(view, root, 'Harbour Award', 'harbour award')
    assert.equal(revoke().disabled, true, 'a reason needs three characters')
    await fillIn(view, root, 'Reason', 'Wrong artist')
    assert.equal(revoke().disabled, false, 'the name matches without regard to case')
    await submit(view, root.querySelector('form'))
    assert.deepEqual(posted[0], { id: 'd2', reason: 'Wrong artist', confirmation: 'harbour award', expected_awards: 5, expected_members: 3 })
    assert.match(root.textContent, /The number of awards changed since you opened this/)
    assert.match(root.textContent, /Members affected4/)
    assert.equal(revoke().disabled, true, 'the name has to be typed again')

    await fillIn(view, root, 'Harbour Award', 'Harbour Award')
    await submit(view, root.querySelector('form'))
    assert.deepEqual(posted[1], { id: 'd2', reason: 'Wrong artist', confirmation: 'Harbour Award', expected_awards: 6, expected_members: 4 })
    assert.equal(doc(view).querySelector('[role="dialog"]'), null)
    const toast = toasts().find((entry) => entry.title === 'Badge revoked')
    assert.match(toast.description, /6 awards removed from 4 members\. It stays revoked until an administrator reactivates it\./)
  }, {}, 1440)
})

test('Reactivate badge dialog: needs a reason, posts it, and reports a refusal or the outcome', async (t) => {
  const posted = []
  let answer = json({ error: 'Not revoked any more' }, 409)
  const routes = {
    ...base,
    '/api/badges/admin': json({ definitions: [revoked] }),
    '/api/badges/admin/reactivation': (init) => { posted.push(JSON.parse(init.body)); return answer.clone() },
  }
  await mount(t, badgesPage(), routes, async (view) => {
    await press(view, await menuItem(view, 'Meadow Award', 'Reactivate badge…'))
    const root = dialog(view)
    assert.match(root.textContent, /Reactivate “Meadow Award”\?/)
    assert.match(root.textContent, /Revoked .*: Wrong artist/)
    assert.equal(button(root, 'Reactivate badge').disabled, true)
    await fillIn(view, root, 'Reason', ' x ')
    assert.equal(button(root, 'Reactivate badge').disabled, true)
    await fillIn(view, root, 'Reason', ' Revoked by mistake ')
    await submit(view, root.querySelector('form'))
    assert.deepEqual(posted, [{ id: 'd3', reason: 'Revoked by mistake' }])
    assert.match(root.textContent, /Not revoked any more/)
    answer = json({ reactivated: true })
    await submit(view, root.querySelector('form'))
    assert.equal(doc(view).querySelector('[role="dialog"]'), null)
    assert.ok(toasts().some((toast) => toast.title === 'Badge reactivated'))
  }, {}, 1440)
})

test('Revoke badge dialog: a stale answer without new numbers reads the counts again', async (t) => {
  let reads = 0
  const routes = {
    ...base,
    '/api/badges/admin': json({ definitions: [earned] }),
    '/api/badges/admin/revocation': (init) => {
      if (init?.method === 'POST') return json({ stale: true }, 409)
      reads += 1
      return json({ awards: 4 + reads, members: 3 })
    },
  }
  await mount(t, badgesPage(), routes, async (view) => {
    await press(view, await menuItem(view, 'Harbour Award', 'Revoke from all members…'))
    const root = dialog(view)
    assert.match(root.textContent, /Award records removed5/)
    await fillIn(view, root, 'Reason', 'Wrong artist')
    await fillIn(view, root, 'Harbour Award', 'Harbour Award')
    await submit(view, root.querySelector('form'))
    assert.equal(reads, 2, 'the counts were read again')
    assert.match(root.textContent, /The number of awards changed since you opened this/)
    assert.match(root.textContent, /Award records removed6/)
  }, {}, 1440)
})

test('A person who may manage secret badges but not revoke them is offered neither revoking nor reactivating (V2.3.6)', async (t) => {
  const routes = { '/api/profile': json(delegateProfile('badges.manage')), '/api/badges/admin': json({ definitions: [open, earned, revoked] }) }
  const labels = async (view, name) => {
    const trigger = view.container.querySelector(`[aria-label="More actions for ${name}"]`)
    if (!trigger) return []
    await act(async () => { trigger.dispatchEvent(new view.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })) })
    await view.settle()
    const found = [...doc(view).querySelectorAll('[role="menuitem"]')].map((node) => node.textContent.trim())
    await act(async () => { doc(view).activeElement.dispatchEvent(new view.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })) })
    await view.settle()
    return found
  }
  await mount(t, badgesPage({}), routes, async (view) => {
    for (const name of ['Lantern Award', 'Harbour Award', 'Meadow Award']) {
      assert.match(view.text(), new RegExp(name))
      assert.doesNotMatch((await labels(view, name)).join(' '), /Revoke|Reactivate/, name)
    }
    assert.ok((await labels(view, 'Harbour Award')).length > 0, 'what they may do is there')
    assert.deepEqual([...view.container.querySelectorAll('button')].filter((node) => /Revoke|Reactivate/.test(node.textContent)), [])
  }, {}, 1440)
})

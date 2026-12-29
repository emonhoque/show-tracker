// Temporary recovery of unsaved profile and Settings text: what may be stored, for how long, for whom, and every way it is removed.
// The rules are tested on the pure module with a fake storage; the editors are rendered through the shared Settings harness, with the
// session storage a page load would find seeded from a previous visit (each mount is a new browser document, like a reload).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { act, createElement } from 'react'
import { json, mount, page, memberProfile, type } from '../helpers/ui/route-harness.mjs'

const drafts = await import('../../lib/settings-drafts.ts')
const browser = await import('../../lib/settings-drafts-browser.ts')

class FakeStorage {
  #map = new Map()
  get length() { return this.#map.size }
  key(index) { return [...this.#map.keys()][index] ?? null }
  getItem(key) { return this.#map.has(key) ? this.#map.get(key) : null }
  setItem(key, value) { this.#map.set(key, String(value)) }
  removeItem(key) { this.#map.delete(key) }
}

const NOW = 1_800_000_000_000
const ME = 'aaaaaaaa-0000-4000-8000-000000000001'
const THEM = 'bbbbbbbb-0000-4000-8000-000000000002'
const source = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')

test('drafts are kept per account and per editor, and an account id that could build another key is refused', () => {
  assert.notEqual(drafts.draftKey(ME, 'bio'), drafts.draftKey(THEM, 'bio'))
  assert.notEqual(drafts.draftKey(ME, 'bio'), drafts.draftKey(ME, 'username'))
  assert.ok(drafts.draftKey(ME, 'bio').startsWith(drafts.DRAFT_KEY_PREFIX))
  for (const bad of [null, undefined, '', 'a:b', `${ME}:profile`, 'x'.repeat(65), 'sp ace']) assert.equal(drafts.draftKey(bad, 'bio'), null, String(bad))
  assert.equal(drafts.draftKey(ME, 'password'), null)
  const store = new FakeStorage()
  assert.equal(drafts.writeDraft(store, null, 'bio', { bio: 'x' }, NOW), false)
  assert.equal(store.length, 0)
})

test('only the allow-listed text fields can be stored, and none of them is a credential', () => {
  assert.deepEqual(drafts.DRAFT_FIELDS, { username: ['username'], bio: ['bio'], profile: ['displayName', 'pronouns'] })
  const names = Object.values(drafts.DRAFT_FIELDS).flat().join(' ')
  assert.doesNotMatch(names, /pass|token|secret|code|email|key|session|otp|link/i)

  const store = new FakeStorage()
  assert.equal(drafts.writeDraft(store, ME, 'profile', { displayName: 'Ada', pronouns: 'she/her', password: 'hunter2', token: 't', email: 'a@b.c' }, NOW), true)
  const stored = JSON.parse(store.getItem(drafts.draftKey(ME, 'profile')))
  assert.deepEqual(Object.keys(stored.fields).sort(), ['displayName', 'pronouns'])
  assert.doesNotMatch(store.getItem(drafts.draftKey(ME, 'profile')), /hunter2|a@b\.c/)
  assert.deepEqual(drafts.readDraft(store, ME, 'profile', NOW + 1), { displayName: 'Ada', pronouns: 'she/her' })
  // A field that is missing is refused rather than half stored.
  assert.equal(drafts.writeDraft(store, ME, 'profile', { displayName: 'Only name' }, NOW), false)
  // Text beyond the limit is cut when stored.
  drafts.writeDraft(store, ME, 'bio', { bio: 'b'.repeat(5000) }, NOW)
  assert.equal(drafts.readDraft(store, ME, 'bio', NOW).bio.length, drafts.DRAFT_LIMITS.bio)
})

test('what is read back is validated: extra fields, wrong types, wrong versions, oversize text and future dates are dropped', () => {
  const store = new FakeStorage()
  const put = (scope, value) => store.setItem(drafts.draftKey(ME, scope), typeof value === 'string' ? value : JSON.stringify(value))
  const entry = (fields, over = {}) => ({ v: 1, savedAt: NOW, fields, ...over })
  put('bio', entry({ bio: 'ok' }))
  assert.deepEqual(drafts.readDraft(store, ME, 'bio', NOW), { bio: 'ok' })
  for (const bad of [
    entry({ bio: 'ok', password: 'x' }), entry({}), entry({ bio: 7 }), entry({ bio: 'x'.repeat(1001) }), entry({ username: 'wrong editor' }),
    entry({ bio: 'ok' }, { v: 2 }), entry({ bio: 'ok' }, { savedAt: 'now' }), entry({ bio: 'ok' }, { savedAt: NOW + 3_600_000 }),
    entry([]), { v: 1, savedAt: NOW }, [], 'not json', '"text"', 'null', '',
  ]) {
    put('bio', bad)
    assert.equal(drafts.readDraft(store, ME, 'bio', NOW), null, JSON.stringify(bad))
  }
})

test('a draft lives for a short time after the last edit and is ignored, then removed, when it is older', () => {
  assert.ok(drafts.DRAFT_TTL_MS <= 60 * 60 * 1000, 'short-lived')
  const store = new FakeStorage()
  drafts.writeDraft(store, ME, 'username', { username: 'new_name' }, NOW)
  assert.deepEqual(drafts.readDraft(store, ME, 'username', NOW + drafts.DRAFT_TTL_MS), { username: 'new_name' })
  assert.equal(drafts.readDraft(store, ME, 'username', NOW + drafts.DRAFT_TTL_MS + 1), null)
  drafts.writeDraft(store, ME, 'username', { username: 'newer' }, NOW + drafts.DRAFT_TTL_MS) // each edit renews it
  assert.deepEqual(drafts.readDraft(store, ME, 'username', NOW + drafts.DRAFT_TTL_MS + 10), { username: 'newer' })
  drafts.purgeDrafts(store, ME, NOW + 3 * drafts.DRAFT_TTL_MS)
  assert.equal(store.length, 0, 'purging removes the expired draft')
})

test('clearing removes one editor, or every account\'s drafts but nothing unrelated; purging keeps only this account\'s current drafts', () => {
  const store = new FakeStorage()
  store.setItem('unrelated', 'keep')
  drafts.writeDraft(store, ME, 'bio', { bio: 'mine' }, NOW)
  drafts.writeDraft(store, ME, 'username', { username: 'mine' }, NOW)
  drafts.writeDraft(store, THEM, 'bio', { bio: 'theirs' }, NOW)
  store.setItem(`${drafts.DRAFT_KEY_PREFIX}${ME}:garbage`, '{}')
  store.setItem(`${drafts.DRAFT_KEY_PREFIX}nonsense`, '{}')

  drafts.purgeDrafts(store, ME, NOW + 1)
  assert.deepEqual(drafts.readDraft(store, ME, 'bio', NOW + 1), { bio: 'mine' })
  assert.equal(drafts.readDraft(store, THEM, 'bio', NOW + 1), null, 'another account\'s draft is removed, not just hidden')
  assert.equal(store.getItem(drafts.draftKey(THEM, 'bio')), null)
  assert.equal(store.length, 3, 'two of mine and the unrelated key; malformed keys are gone')

  drafts.clearDraft(store, ME, 'bio')
  assert.equal(drafts.readDraft(store, ME, 'bio', NOW + 1), null)
  assert.deepEqual(drafts.readDraft(store, ME, 'username', NOW + 1), { username: 'mine' })
  drafts.clearAllDrafts(store)
  assert.equal(store.length, 1)
  assert.equal(store.getItem('unrelated'), 'keep')
})

test('a draft saved before the latest sign-out is never offered again, one saved after it is', () => {
  const store = new FakeStorage()
  const shared = new FakeStorage()
  drafts.writeDraft(store, ME, 'bio', { bio: 'before' }, NOW)
  drafts.markSignedOut(shared, NOW + 5)
  assert.equal(drafts.readSignedOutAt(shared), NOW + 5)
  assert.equal(drafts.readDraft(store, ME, 'bio', NOW + 10, drafts.readSignedOutAt(shared)), null)
  drafts.writeDraft(store, ME, 'bio', { bio: 'after' }, NOW + 20)
  assert.deepEqual(drafts.readDraft(store, ME, 'bio', NOW + 30, drafts.readSignedOutAt(shared)), { bio: 'after' })
  for (const junk of [null, '', 'abc', '-4', '0']) { shared.setItem(drafts.SIGNED_OUT_KEY, junk ?? ''); assert.equal(drafts.readSignedOutAt(shared), 0) }
  const refusing = { setItem() { throw new Error('refused') }, getItem() { throw new Error('refused') } }
  assert.doesNotThrow(() => drafts.markSignedOut(refusing, NOW))
  assert.equal(drafts.readSignedOutAt(refusing), 0)
})

test('on the server, or where storage is refused, nothing is read, stored or thrown (no hydration difference)', async () => {
  assert.equal(typeof window, 'undefined')
  assert.equal(browser.readSettingsDraft(ME, 'bio'), null)
  assert.doesNotThrow(() => { browser.saveSettingsDraft(ME, 'bio', { bio: 'x' }); browser.discardSettingsDraft(ME, 'bio'); browser.discardAllSettingsDrafts() })
  assert.doesNotThrow(() => browser.startSettingsDrafts(ME)())
  const { renderToString } = await import('react-dom/server')
  const { CommunityProfileSettings } = await import('../../components/CommunityProfileSettings.tsx')
  const html = renderToString(createElement(CommunityProfileSettings, { username: 'fixture', bio: 'Saved bio.', accountId: ME, onSaved() {} }))
  assert.match(html, /Saved bio\./)
  assert.doesNotMatch(html, /Restored your unsaved changes/)
  assert.doesNotMatch(html, /<textarea/)
  const full = { setItem() { throw new Error('quota') }, getItem() { throw new Error('refused') }, removeItem() { throw new Error('refused') }, length: 0, key: () => null }
  assert.equal(drafts.writeDraft(full, ME, 'bio', { bio: 'x' }, NOW), false)
  assert.equal(drafts.readDraft(full, ME, 'bio', NOW), null)
  assert.doesNotThrow(() => { drafts.clearDraft(full, ME, 'bio'); drafts.clearAllDrafts(full); drafts.purgeDrafts(full, ME, NOW) })
})

// ---- The editors ----

const accountPage = (seed = {}) => async () => {
  window.history.replaceState(null, '', '/profile/settings/account')
  for (const [key, value] of Object.entries(seed)) window.sessionStorage.setItem(key, value)
  return page('components/settings/SettingsWorkspace.tsx')()
}
const me = { ...memberProfile, id: ME, username: 'fixture', bio: 'Synthetic bio.' }
const baseRoutes = {
  '/api/profile': json(me),
  '/api/profile/expense-visibility': json({ show_expenses_by_default: false }),
  '/api/profile/attendance-name-sharing': json({ share_attendance_names: true }),
}
const key = (account, scope) => drafts.draftKey(account, scope)
const stored = (view, account, scope) => view.window.sessionStorage.getItem(key(account, scope))
const entry = (fields, savedAt = Date.now()) => JSON.stringify({ v: 1, savedAt, fields })
const notices = (view) => [...view.container.querySelectorAll('[data-slot="alert"]')].filter((node) => /Restored your unsaved changes/.test(node.textContent))
const clickIn = async (view, scope, label) => {
  const target = [...view.window.document.querySelectorAll(`${scope} button`)].find((node) => (node.getAttribute('aria-label') ?? node.textContent.trim()) === label)
  assert.ok(target, `no "${label}" in ${scope}`)
  await act(async () => target.click())
  await view.settle()
}

test('typing a username or bio keeps it for this account only, and typing back to the saved text keeps nothing', async (t) => {
  await mount(t, accountPage(), baseRoutes, async (view) => {
    await view.click('Edit bio')
    await type(view, view.container.querySelector('#settings-bio'), 'A longer bio in progress')
    assert.deepEqual(JSON.parse(stored(view, ME, 'bio')).fields, { bio: 'A longer bio in progress' })
    assert.equal(stored(view, THEM, 'bio'), null)
    await type(view, view.container.querySelector('#settings-bio'), 'Synthetic bio.')
    assert.equal(stored(view, ME, 'bio'), null, 'equal to the saved bio: nothing to recover')

    await view.click('Edit username')
    await type(view, view.container.querySelector('.settings-editor input'), 'fresh_name')
    assert.deepEqual(JSON.parse(stored(view, ME, 'username')).fields, { username: 'fresh_name' })
    const everything = [...Array(view.window.sessionStorage.length).keys()].map((index) => view.window.sessionStorage.key(index))
    assert.ok(everything.every((name) => name.startsWith(drafts.DRAFT_KEY_PREFIX + ME)), 'only this account\'s drafts exist')
    assert.equal(view.window.localStorage.length, 0, 'nothing is put in shared storage while typing')
  })
})

test('after a reload the unsaved username and bio come back with a notice, without moving focus, and the page still warns before leaving', async (t) => {
  const seed = {
    [key(ME, 'username')]: entry({ username: 'half_typed' }),
    [key(ME, 'bio')]: entry({ bio: 'Half a bio' }),
  }
  await mount(t, accountPage(seed), baseRoutes, async (view) => {
    assert.equal(view.container.querySelector('.settings-editor input').value, 'half_typed')
    assert.equal(view.container.querySelector('#settings-bio').value, 'Half a bio')
    assert.equal(notices(view).length, 2)
    assert.ok(view.container.querySelector('[data-slot="alert"][role="status"]'), 'announced politely, not as an alert')
    assert.notEqual(view.window.document.activeElement, view.container.querySelector('.settings-editor input'))
    assert.notEqual(view.window.document.activeElement, view.container.querySelector('#settings-bio'))
    assert.ok(view.window.document.querySelector('button[aria-label="Discard restored username changes"]'))
    assert.ok(view.window.document.querySelector('button[aria-label="Discard restored bio changes"]'))
    await act(async () => { view.window.history.pushState(null, '', '/profile/settings') })
    await view.settle()
    assert.match(view.container.querySelector('.settings-nav-link[data-section="account"]').textContent, /Unsaved/)
  })
})

test('Discard on the notice and Cancel both return the editor to what is saved and remove the draft; only that editor changes', async (t) => {
  const seed = { [key(ME, 'username')]: entry({ username: 'half_typed' }), [key(ME, 'bio')]: entry({ bio: 'Half a bio' }) }
  await mount(t, accountPage(seed), baseRoutes, async (view) => {
    await view.click('Discard restored username changes')
    assert.equal(stored(view, ME, 'username'), null)
    assert.ok(!view.has('.settings-editor input'), 'the username editor closed')
    assert.match(view.text(), /@fixture/)
    assert.equal(view.container.querySelector('#settings-bio').value, 'Half a bio', 'the bio draft is untouched')
    assert.ok(stored(view, ME, 'bio'))
    assert.equal(notices(view).length, 1)
    assert.equal(view.window.document.activeElement.getAttribute('aria-label'), 'Edit username', 'focus returns to the row that was restored')
    await view.click('Cancel bio editing')
    assert.equal(stored(view, ME, 'bio'), null)
    assert.equal(notices(view).length, 0)
    assert.match(view.text(), /Synthetic bio\./)
  })
})

test('saving removes the draft; a refused save keeps it', async (t) => {
  let fail = true
  const routes = { ...baseRoutes, '/api/profile/bio': () => (fail ? json({ error: 'Save refused' }, 500) : json({ bio: 'Half a bio' })) }
  await mount(t, accountPage({ [key(ME, 'bio')]: entry({ bio: 'Half a bio' }) }), routes, async (view) => {
    await view.click('Save bio')
    assert.match(view.container.querySelector('[role="alert"]')?.textContent ?? '', /Save refused/)
    assert.ok(stored(view, ME, 'bio'), 'still recoverable after a failed save')
    fail = false
    await view.click('Save bio')
    assert.match(view.text(), /Bio saved/)
    assert.equal(stored(view, ME, 'bio'), null)
    assert.equal(notices(view).length, 0)
  })
})

test('a draft from another account, an expired one, one equal to what is saved, or a hand-edited one is not restored, and the first two are removed', async (t) => {
  const seed = {
    [key(THEM, 'bio')]: entry({ bio: 'Someone else\'s text' }),
    [key(ME, 'username')]: entry({ username: 'stale_name' }, Date.now() - drafts.DRAFT_TTL_MS - 5000),
    [key(ME, 'bio')]: entry({ bio: 'Synthetic bio.' }),
    [`${drafts.DRAFT_KEY_PREFIX}${ME}:profile`]: JSON.stringify({ v: 1, savedAt: Date.now(), fields: { displayName: 'X', pronouns: '', password: 'p' } }),
  }
  await mount(t, accountPage(seed), baseRoutes, async (view) => {
    assert.ok(!view.has('.settings-editor input, #settings-bio'))
    assert.equal(notices(view).length, 0)
    assert.equal(stored(view, THEM, 'bio'), null)
    assert.equal(stored(view, ME, 'username'), null)
    assert.equal(stored(view, ME, 'profile'), null, 'a malformed draft is removed too')
    assert.ok(!view.container.textContent.includes('Someone else'))
  })
})

test('a draft saved before the latest sign-out, in any tab, is not offered again', async (t) => {
  const seed = { [key(ME, 'bio')]: entry({ bio: 'Typed before signing out' }, Date.now() - 1000) }
  await mount(t, async () => {
    window.localStorage.setItem(drafts.SIGNED_OUT_KEY, String(Date.now() - 500))
    return accountPage(seed)()
  }, baseRoutes, async (view) => {
    assert.ok(!view.has('#settings-bio'))
    assert.equal(stored(view, ME, 'bio'), null)
  })
})

test('Edit profile: typed name and pronouns survive a reload; the notice offers Continue editing or Discard, and the dialog does not open by itself', async (t) => {
  const seed = { [key(ME, 'profile')]: entry({ displayName: 'Renamed In Progress', pronouns: 'they/them' }) }
  await mount(t, accountPage(seed), baseRoutes, async (view) => {
    assert.equal(view.window.document.querySelector('[role="dialog"]'), null)
    assert.equal(notices(view).length, 1)
    await clickIn(view, '.settings-identity-actions', 'Continue editing profile')
    const dialog = view.window.document.querySelector('[role="dialog"]')
    assert.equal(dialog.querySelector('input[name="display_name"]').value, 'Renamed In Progress')
    assert.equal(dialog.querySelector('input[name="pronouns"]').value, 'they/them')
    assert.match(dialog.textContent, /Restored your unsaved changes/)
    // Discard inside the dialog returns both fields to what is saved.
    await clickIn(view, '[role="dialog"]', 'Discard restored profile changes')
    assert.equal(dialog.querySelector('input[name="display_name"]').value, 'Fixture Member')
    assert.equal(dialog.querySelector('input[name="pronouns"]').value, '')
    assert.equal(stored(view, ME, 'profile'), null)
    assert.doesNotMatch(dialog.textContent, /Restored your unsaved changes/)
  })
})

test('Edit profile: typing is kept, a staged photo is not, and Save, Cancel with discard, and the notice\'s Discard each remove the draft', async (t) => {
  let patched = null
  const routes = {
    ...baseRoutes,
    '/api/profile': (init) => {
      if (init?.method === 'PATCH') { patched = Object.fromEntries(init.body.entries()); return json({ display_name: patched.display_name, avatar_url: null, pronouns: patched.pronouns || null }) }
      return json(me)
    },
  }
  await mount(t, accountPage(), routes, async (view) => {
    await view.click('Edit profile')
    const dialog = () => view.window.document.querySelector('[role="dialog"]')
    await type(view, dialog().querySelector('input[name="display_name"]'), 'New Name')
    await type(view, dialog().querySelector('input[name="pronouns"]'), 'ze/zir')
    assert.deepEqual(JSON.parse(stored(view, ME, 'profile')).fields, { displayName: 'New Name', pronouns: 'ze/zir' })
    // Typed back to the saved values: nothing to recover.
    await type(view, dialog().querySelector('input[name="display_name"]'), 'Fixture Member')
    await type(view, dialog().querySelector('input[name="pronouns"]'), '')
    assert.equal(stored(view, ME, 'profile'), null)

    await type(view, dialog().querySelector('input[name="display_name"]'), 'Saved Name')
    assert.ok(stored(view, ME, 'profile'))
    await clickIn(view, '[role="dialog"]', 'Save changes')
    assert.equal(patched.display_name, 'Saved Name')
    assert.equal(stored(view, ME, 'profile'), null, 'saved: removed')

    await view.click('Edit profile')
    await type(view, dialog().querySelector('input[name="display_name"]'), 'Abandoned Name')
    assert.ok(stored(view, ME, 'profile'))
    await clickIn(view, '[role="dialog"]', 'Cancel')
    const confirm = [...view.window.document.querySelectorAll('[role="dialog"]')].find((node) => /Discard changes\?/.test(node.textContent))
    await act(async () => [...confirm.querySelectorAll('button')].find((node) => node.textContent.trim() === 'Discard').click())
    await view.settle()
    assert.equal(stored(view, ME, 'profile'), null, 'discarded: removed')
    assert.equal(notices(view).length, 0)
  })
})

test('signing out removes every draft and tells other tabs; a tab that is told keeps its text on screen but stops storing it', async (t) => {
  const seed = { [key(ME, 'profile')]: entry({ displayName: 'Typed', pronouns: '' }), [key(THEM, 'bio')]: entry({ bio: 'Theirs' }) }
  await mount(t, accountPage(seed), baseRoutes, async (view) => {
    assert.equal(view.window.sessionStorage.length, 1, 'the other account\'s draft went when Settings opened')
    // The sign-out actions call this (checked in the next test); the form action itself is not run by the jsdom harness.
    browser.discardAllSettingsDrafts()
    assert.equal(view.window.sessionStorage.length, 0, 'every account\'s drafts are gone')
    assert.ok(Number(view.window.localStorage.getItem(drafts.SIGNED_OUT_KEY)) > 0, 'a timestamp, never account data')
    assert.ok(!view.window.localStorage.getItem(drafts.SIGNED_OUT_KEY).includes(ME))
  })

  await mount(t, accountPage({ [key(ME, 'bio')]: entry({ bio: 'Mine' }) }), baseRoutes, async (view) => {
    assert.ok(stored(view, ME, 'bio'))
    // Another tab signs out: the browser tells this one through a storage event on the shared key.
    await act(async () => { view.window.dispatchEvent(new view.window.StorageEvent('storage', { key: drafts.SIGNED_OUT_KEY, newValue: String(Date.now()) })) })
    assert.equal(stored(view, ME, 'bio'), null)
    assert.equal(view.container.querySelector('#settings-bio').value, 'Mine', 'what is on screen stays')
    await type(view, view.container.querySelector('#settings-bio'), 'Mine, edited after the other tab signed out')
    assert.equal(stored(view, ME, 'bio'), null, 'nothing is stored after a sign-out elsewhere')
  })
})

test('every exit from the session clears the drafts: the account menu, Settings, the username page, a lost session and a demo reset', () => {
  for (const file of ['lib/member-session.ts', 'lib/hooks/use-own-profile.ts']) {
    assert.match(source(file), /discardAllSettingsDrafts\(\)/, file)
  }
  // The account menu, Settings and the setup pages share one sign-out path (FT-0354), which is where the drafts are cleared.
  for (const file of ['components/AccountMenu.tsx', 'components/settings/AccountSettings.tsx', 'app/auth/LeaveSetup.tsx']) {
    assert.match(source(file), /signOutThisDevice\(\)/, file)
  }
  assert.match(source('components/settings/AccountSettings.tsx'), /onConfirm=\{\(\) => \{ discardAllSettingsDrafts\(\); resetForm\.current\?\.submit\(\) \}\}/, 'Reset demo')
  const lostSession = source('lib/hooks/use-own-profile.ts')
  assert.ok(lostSession.indexOf('discardAllSettingsDrafts()') < lostSession.indexOf("router.push('/auth/login')"), 'a 401 clears before leaving')
})

test('drafts live in tab storage only: the pure module and its browser layer never touch cookies, IndexedDB, caches, the network or localStorage drafts', () => {
  for (const file of ['lib/settings-drafts.ts', 'lib/settings-drafts-browser.ts']) {
    const text = source(file).replace(/\/\/.*$/gm, '')
    assert.doesNotMatch(text, /document\.cookie|indexedDB|caches\.|fetch\(|XMLHttpRequest|navigator\.sendBeacon|history\.(push|replace)State|popstate/, file)
  }
  // localStorage is read and written only for the sign-out timestamp.
  const text = source('lib/settings-drafts-browser.ts')
  assert.equal([...text.matchAll(/area\('localStorage'\)/g)].length, 3)
  assert.doesNotMatch(source('lib/settings-drafts.ts'), /localStorage/)
})

test('signing out without a connection says so and clears nothing; a dropped request says so and keeps drafts; a real one leaves for the sign-in page', async (t) => {
  const seed = { [key(ME, 'bio')]: entry({ bio: 'Mine' }) }
  await mount(t, accountPage(seed), baseRoutes, async (view) => {
    const { signOutThisDevice } = await import('../../lib/sign-out-client.ts')
    const online = (value) => Object.defineProperty(globalThis.navigator, 'onLine', { value, configurable: true })
    let asked = 0
    try {
      online(false)
      globalThis.routeSignOut = async () => { asked += 1 }
      assert.match(await signOutThisDevice(), /could not be signed out/)
      assert.equal(asked, 0, 'the server is not asked')
      assert.ok(stored(view, ME, 'bio'), 'what this device holds stays')

      online(true)
      globalThis.routeSignOut = async () => { throw new TypeError('Failed to fetch') }
      assert.match(await signOutThisDevice(), /could not be signed out/)

      const redirect = Object.assign(new Error('NEXT_REDIRECT'), { digest: 'NEXT_REDIRECT;replace;/auth/login;303;' })
      globalThis.routeSignOut = async () => { throw redirect }
      view.window.localStorage.setItem('show-tracker.member', ME)
      assert.ok(stored(view, ME, 'bio'), 'a sign-out that failed discarded nothing')
      // Signed out: what the browser holds goes, which tells the other tabs, and the page is replaced; the button stays busy until then.
      assert.equal(await Promise.race([signOutThisDevice(), new Promise((resolve) => setTimeout(resolve, 100, 'on its way'))]), 'on its way')
      assert.equal(stored(view, ME, 'bio'), null)
      assert.equal(view.window.localStorage.getItem('show-tracker.member'), null)
      const { isLeavingForGood } = await import('../../lib/unsaved-work.ts')
      assert.equal(isLeavingForGood(), true, 'no "Leave site?" question holds the page back')
    } finally {
      delete globalThis.routeSignOut
    }
  })
})

test('unsaved work, here or in another tab, is asked about before signing out; staying signs nobody out and discards nothing', async (t) => {
  const seed = { [key(ME, 'bio')]: entry({ bio: 'Mine' }) }
  await mount(t, accountPage(seed), baseRoutes, async (view) => {
    const { signOutThisDevice } = await import('../../lib/sign-out-client.ts')
    const { markUnsaved } = await import('../../lib/unsaved-work.ts')
    let held = [{ name: 'show-tracker-unsaved:another-tab', mode: 'exclusive' }], asked = 0
    Object.defineProperty(globalThis.navigator, 'onLine', { value: true, configurable: true })
    Object.defineProperty(globalThis.navigator, 'locks', { value: { query: async () => ({ held, pending: [] }), request: async (_name, work) => work() }, configurable: true })
    globalThis.routeSignOut = async () => { asked += 1; return 'Could not sign out. Try again.' }
    const answer = async (label, text) => {
      const signingOut = signOutThisDevice()
      await view.settle?.()
      let dialog = null
      for (let i = 0; i < 100 && !dialog; i += 1) { await act(() => new Promise((resolve) => setTimeout(resolve, 10))); dialog = view.window.document.querySelector('[role="dialog"], [role="alertdialog"]') }
      assert.match(dialog.textContent, text)
      await act(async () => { [...dialog.querySelectorAll('button')].find((button) => button.textContent === label).click() })
      const result = await signingOut
      await act(() => new Promise((resolve) => setTimeout(resolve, 450))) // the dialog takes itself off the page
      return result
    }
    try {
      assert.equal(await answer('Stay', /Another tab has changes that are not saved/), '')
      assert.equal(asked, 0)
      assert.ok(stored(view, ME, 'bio'))
      const saved = markUnsaved()
      assert.equal(await answer('Sign out anyway', /This tab and another one have changes/), 'Could not sign out. Try again.')
      assert.equal(asked, 1)
      assert.ok(stored(view, ME, 'bio'), 'the server refused, so nothing is discarded')
      saved(); held = []
      await signOutThisDevice()
      assert.equal(asked, 2, 'nothing unsaved: no further question')
    } finally {
      delete globalThis.routeSignOut
      delete globalThis.navigator.locks
    }
  })
})

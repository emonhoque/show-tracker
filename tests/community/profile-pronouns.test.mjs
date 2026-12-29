// V2.1 Task 8: optional member pronouns. The validation rules, the shared field (onboarding and Edit profile), the Edit profile dialog's
// save, and how the community profile shows them. The routes, the onboarding action and the database are covered by
// member-routes.test.mjs and tests/db/baseline.test.mjs. Rendered with the shared jsdom harness: real components, stubbed fetch, no network.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement, useState } from 'react'
import { root, json, mount, page, memberProfile, type } from '../helpers/ui/route-harness.mjs'

const { PRONOUNS_MAX, pronounsProblem, pronounsSchema } = await import(new URL('lib/member-profile.ts', root).href)
const { PronounsField } = await import(new URL('components/PronounsField.tsx', root).href)

const parse = (value) => pronounsSchema.safeParse(value)
const value = (value) => { const result = parse(value); assert.ok(result.success, `${JSON.stringify(value)} was refused`); return result.data }

test('pronouns are free text: any wording is kept exactly as typed, only the outer whitespace goes', () => {
  for (const text of ['he/him', 'she/her', 'they/them', 'he/him/his', 'they/them/theirs', 'she/they', 'He/Him', 'THEY/THEM', 'ze/hir',
    'xe / xem', 'it/its (but ask)', 'any pronouns', 'ça/lui', 'он/его', '彼/彼の', 'ze/zir ✦', 'she/her 🏳️‍🌈', 'he/him; they/them', 'he / him,  she']) {
    assert.equal(value(text), text, text)
  }
  assert.equal(value('  she/they \t'), 'she/they')
  assert.equal(value(' they/them　'), 'they/them', 'Unicode spaces at the ends go too')
  assert.equal(value('she  /  they'), 'she  /  they', 'internal spacing is the member\'s own')
})

test('an empty value is no value', () => {
  for (const empty of ['', '   ', '\n', '\t  ', null]) assert.equal(value(empty), null, JSON.stringify(empty))
})

test('the limit is 50 characters, counted as characters and not as UTF-16 units or bytes', () => {
  assert.equal(PRONOUNS_MAX, 50)
  assert.equal(value('x'.repeat(50)), 'x'.repeat(50))
  assert.equal(value('😀'.repeat(50)), '😀'.repeat(50), '50 emoji are 100 UTF-16 units and 200 bytes')
  assert.equal(value('é'.repeat(50)), 'é'.repeat(50))
  assert.equal(parse('x'.repeat(51)).success, false)
  assert.equal(parse('😀'.repeat(51)).success, false)
  assert.equal(value(' ' + 'x'.repeat(50) + ' '), 'x'.repeat(50), 'the limit applies to the trimmed value')
  assert.match(pronounsProblem('x'.repeat(51)), /50 characters/)
})

test('one line of plain text only: control characters, line breaks and separators are refused, never reshaped', () => {
  for (const bad of ['he\nhim', 'he/him\r\nthey/them', 'he\rhim', 'he\thim', 'he\u0000him', 'he\u0007him', 'he\u001bhim', 'he\u007fhim', 'he\u0085him', 'he\u009fhim',
    'he him', 'he him']) {
    assert.equal(parse(bad).success, false, JSON.stringify(bad))
  }
  assert.match(pronounsProblem('he\nhim'), /single line/)
  assert.equal(value('he/him\n'), 'he/him', 'a trailing line break is outer whitespace')
})

test('only text is accepted', () => {
  for (const bad of [undefined, 5, true, {}, [], ['he/him']]) assert.equal(parse(bad).success, false, JSON.stringify(bad))
  assert.equal(parse(5).error.issues[0].message, 'Pronouns must be text.')
  assert.equal(pronounsProblem(''), null)
  assert.equal(pronounsProblem('they/them'), null)
})

test('markup is just characters to the rules: it is kept as typed (the profile renders it as text, tested below)', () => {
  assert.equal(value('<b>he</b>/<i>him</i>'), '<b>he</b>/<i>him</i>')
})

function Harness({ initial = '', error }) {
  const [text, setText] = useState(initial)
  return createElement('form', null, createElement(PronounsField, { name: 'pronouns', value: text, onChange: setText, error }))
}

test('the Pronouns field: label, placeholder and supporting text, optional, with live guidance only for a value that would be refused', async (t) => {
  await mount(t, async () => ({ default: Harness }), {}, async (view) => {
    const input = view.container.querySelector('input[name="pronouns"]')
    assert.equal(view.container.querySelector('label').textContent.trim(), 'Pronouns')
    assert.equal(input.getAttribute('placeholder'), 'e.g. he/him, she/her, they/them')
    assert.equal(input.getAttribute('maxlength'), '50')
    assert.notEqual(input.getAttribute('aria-required'), 'true', 'optional')
    assert.equal(input.required, false)
    assert.match(view.text(), /How you’d like others to refer to you\./)
    assert.ok(!view.has('[data-slot="field-error"]'), 'empty is fine, with no message')
    await type(view, input, 'they/them')
    assert.ok(!view.has('[data-slot="field-error"]'))
    await type(view, input, 'ze/zir ✦ 彼')
    assert.ok(!view.has('[data-slot="field-error"]'))
    await type(view, input, 'x'.repeat(51))
    assert.match(view.container.querySelector('[data-slot="field-error"]').textContent, /50 characters/)
    assert.equal(input.getAttribute('aria-invalid'), 'true')
    await type(view, input, '')
    assert.ok(!view.has('[data-slot="field-error"]'))
  })
})

const profileRow = (over = {}) => ({ ...memberProfile, ...over })
const patchBodies = []
// The canonical Account category of Settings, as the Settings suite mounts it.
const accountPage = async () => {
  window.history.replaceState(null, '', '/profile/settings/account')
  return page('components/settings/SettingsWorkspace.tsx')()
}
const otherRoutes = {
  '/api/profile/expense-visibility': json({ show_expenses_by_default: false }),
  '/api/profile/attendance-name-sharing': json({ share_attendance_names: true }),
}

async function openEditProfile(view) {
  await view.click('Edit profile')
  await view.settle()
  const dialog = view.window.document.querySelector('[role="dialog"]')
  assert.ok(dialog, 'the Edit profile dialog did not open')
  return dialog
}

const button = (dialog, label) => [...dialog.querySelectorAll('button')].find((entry) => entry.textContent.trim() === label)

async function saveWith(t, saved, edit) {
  patchBodies.length = 0
  let current = { ...profileRow(saved) }
  const routes = {
    ...otherRoutes,
    '/api/profile': (init) => {
      if (init?.method === 'PATCH') {
        patchBodies.push(Object.fromEntries(init.body.entries()))
        current = { ...current, display_name: init.body.get('display_name'), pronouns: init.body.get('pronouns') || null }
        return json({ display_name: current.display_name, avatar_url: current.avatar_url, pronouns: current.pronouns })
      }
      return json(current)
    },
  }
  let result
  await mount(t, accountPage, routes, async (view) => {
    const dialog = await openEditProfile(view)
    result = await edit(view, dialog)
  })
  return result
}

test('Edit profile: the Pronouns field shows the saved value, says who can see it, and is optional', async (t) => {
  await saveWith(t, { pronouns: 'she/they' }, async (view, dialog) => {
    const input = dialog.querySelector('input[name="pronouns"]')
    assert.equal(input.value, 'she/they')
    assert.match(dialog.textContent, /Anyone who can view your profile can see this/)
    assert.match(dialog.textContent, /Leave it empty to show nothing/)
    assert.equal(input.required, false)
  })
})

test('Edit profile: add, edit and clear pronouns; the wording, case and punctuation are sent as typed, trimmed once', async (t) => {
  await saveWith(t, { pronouns: null }, async (view, dialog) => {
    assert.equal(dialog.querySelector('input[name="pronouns"]').value, '')
    await type(view, dialog.querySelector('input[name="pronouns"]'), '  She/They (ask first) ✦ ')
    await act(async () => { button(dialog, 'Save changes').click() })
    await view.settle()
  })
  assert.equal(patchBodies.length, 1)
  assert.equal(patchBodies[0].pronouns, 'She/They (ask first) ✦')

  await saveWith(t, { pronouns: 'she/they' }, async (view, dialog) => {
    await type(view, dialog.querySelector('input[name="pronouns"]'), 'they/them/theirs')
    await act(async () => { button(dialog, 'Save changes').click() })
    await view.settle()
  })
  assert.equal(patchBodies[0].pronouns, 'they/them/theirs')

  await saveWith(t, { pronouns: 'they/them' }, async (view, dialog) => {
    await type(view, dialog.querySelector('input[name="pronouns"]'), '   ')
    await act(async () => { button(dialog, 'Save changes').click() })
    await view.settle()
  })
  assert.equal(patchBodies[0].pronouns, '', 'clearing sends an empty value, which the server stores as none')
})

test('Edit profile: renaming without touching the field sends no pronouns, so a stale dialog never erases what another session saved', async (t) => {
  await saveWith(t, { pronouns: 'they/them' }, async (view, dialog) => {
    await type(view, dialog.querySelector('input[name="display_name"]'), 'Renamed Member')
    await act(async () => { button(dialog, 'Save changes').click() })
    await view.settle()
  })
  assert.equal(patchBodies.length, 1)
  assert.equal(patchBodies[0].display_name, 'Renamed Member')
  assert.equal('pronouns' in patchBodies[0], false)
})

test('Edit profile: a value that would be refused stays in the dialog with a message and nothing is sent', async (t) => {
  await saveWith(t, { pronouns: null }, async (view, dialog) => {
    await type(view, dialog.querySelector('input[name="pronouns"]'), 'x'.repeat(51))
    assert.match(dialog.textContent, /Keep your pronouns to 50 characters/)
    await act(async () => { button(dialog, 'Save changes').click() })
    await view.settle()
    assert.ok(view.window.document.querySelector('[role="dialog"]'), 'the dialog stays open')
  })
  assert.equal(patchBodies.length, 0)
})

const baseProfile = (over = {}) => ({
  id: 'u1', displayName: 'Rowan', avatarUrl: null, username: 'rowan', bio: 'Front row.', pronouns: null, ...over,
})
const viewData = (profile) => ({
  profile,
  viewer: null, totals: { shows: 0, artists: 0, venues: 0, firstAttended: null }, plans: [], shared: null,
  badges: { featured: [], more: [], total: 0 }, wall: { years: [], first: null }, hallOfFame: { concerts: [], sets: [], festivals: [], artists: [], songs: [], albums: [] }, unavailable: [],
})

async function metaOf(t, profile, isOwner = false) {
  // Loaded here, not above: the page brings the dialog with it, which must first load inside a mounted document (as it does for Edit profile).
  const { MemberProfileView } = await import(new URL('components/MemberProfileView.tsx', root).href)
  let meta
  await mount(t, async () => ({ default: () => createElement(MemberProfileView, { data: viewData(profile), isOwner }) }), {}, async (view) => {
    meta = view.container.querySelector('.member-meta')
    meta = { text: meta.textContent, html: meta.innerHTML, pronouns: [...meta.querySelectorAll('.member-pronouns')].map((e) => e.textContent), page: view.text() }
  })
  return meta
}

test('Profile: pronouns appear beside the username in the identity line, as plain text, and nothing appears without them', async (t) => {
  const withPronouns = await metaOf(t, baseProfile({ pronouns: 'they/them' }))
  assert.equal(withPronouns.text, '@rowan · they/them')
  assert.deepEqual(withPronouns.pronouns, ['they/them'])
  assert.match(withPronouns.html, /<bdi class="member-pronouns">they\/them<\/bdi>/, 'isolated, so mixed or right-to-left text cannot reorder what is around it')
  assert.ok(!/badge/i.test(withPronouns.html), 'not a badge')

  for (const none of [null, undefined, '']) {
    const empty = await metaOf(t, baseProfile({ pronouns: none }))
    assert.equal(empty.text, '@rowan', JSON.stringify(none))
    assert.deepEqual(empty.pronouns, [])
    assert.doesNotMatch(empty.page, /Not specified|pronoun/i, 'no placeholder text')
  }
  const noName = await metaOf(t, baseProfile({ username: null, pronouns: 'she/her' }))
  assert.equal(noName.text, 'she/her')
})

test('Profile: a value is never interpreted, whatever it contains, and a long one stays inside the identity line', async (t) => {
  const markup = await metaOf(t, baseProfile({ pronouns: '<img src=x onerror=alert(1)>' }))
  assert.equal(markup.pronouns[0], '<img src=x onerror=alert(1)>')
  assert.ok(!/<img/.test(markup.html), 'escaped, not parsed')
  const long = await metaOf(t, baseProfile({ pronouns: 'W'.repeat(50) }))
  assert.deepEqual(long.pronouns, ['W'.repeat(50)])
  const rtl = await metaOf(t, baseProfile({ pronouns: 'هي/ها' }))
  assert.deepEqual(rtl.pronouns, ['هي/ها'])
  const owner = await metaOf(t, baseProfile({ pronouns: 'he/him' }), true)
  assert.equal(owner.text, '@rowan · he/him')
})

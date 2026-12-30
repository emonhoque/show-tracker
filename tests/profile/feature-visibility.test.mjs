// FT-0384: a member hides the optional features they do not use. One list decides (lib/features.ts); hidden is gone from every page and menu,
// an old link says so, nothing is deleted, and hiding the bucket list says first that its alerts pause. What the database keeps and what
// stays unchanged is in tests/db (baseline, bucket-list-database, figures-application). Shared jsdom harness; no network.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { act, createElement } from 'react'
import { root, json, failure, mount, page } from '../helpers/ui/route-harness.mjs'

const { FEATURES, FEATURE_IDS, choicesAsOffered, featureChoices, featureVisible, hiddenFeatures, offeredFeatures, shownCategories } = await import('../../lib/features.ts')
const { themeRegistry, resolvePalette } = await import('../../lib/theme-registry.ts')
const { keptWhileHidden } = await import('../../lib/feature-words.ts')
const { FeatureVisibilityProvider } = await import(new URL('components/features/FeatureVisibility.tsx', root).href)
const { FeaturePage } = await import(new URL('components/features/FeaturePage.tsx', root).href)
const { PROFILE_SECTIONS, ProfileTabs, shownSections } = await import(new URL('components/ProfileTabs.tsx', root).href)
const NEITHER = ['journal', 'studio']
const NONE = Object.fromEntries(FEATURE_IDS.map((id) => [id, false]))
const id = (n) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`

/** A page as the application's frame shows it to a member with these choices, while nothing is turned off. */
const as = (choices, path, off = []) => async () => {
  const Page = (await page(path)()).default
  return { default: () => createElement(FeatureVisibilityProvider, { initial: choices, off }, createElement(Page)) }
}
const night = (extra = {}) => ({ id: id(1), slug: 'sample-night', title: 'Sample Night', date_time: '2026-01-20T01:00:00Z', time_local: '20:00', venue: 'Hall', city: 'Boston', venue_place: null, poster_url: null,
  show_artists: [], status: 'going', ticket: null, going: [], festival: null, note: { text: 'First time seeing Sample Act', first: true }, ...extra })

test('the list: everything starts shown, only explicit and known choices count, and the server\'s answer is read safely', () => {
  assert.deepEqual(FEATURE_IDS, ['spending', 'merch', 'goals', 'bucket_list', 'journal', 'studio'])
  assert.ok(FEATURE_IDS.every((feature) => featureVisible({}, feature)))
  assert.deepEqual(featureChoices({ spending: false, merch: true, goals: 'false', later: false }), { spending: false, merch: true })
  for (const odd of [null, undefined, 'x', 3, []]) assert.deepEqual(featureChoices(odd), {})
  assert.deepEqual(hiddenFeatures({ goals: false, merch: true }, offeredFeatures(NEITHER)).map((feature) => feature.id), ['goals'])
  // Turned off by an administrator, the Journal and Studio are in no list, count as nothing hidden, and are shown nowhere whatever the member chose. Each
  // has its own switch.
  assert.deepEqual(offeredFeatures(NEITHER).map((feature) => feature.id), ['spending', 'merch', 'goals', 'bucket_list'])
  for (const [on, off] of [['journal', 'studio'], ['studio', 'journal']]) {
    const offered = [off]
    assert.deepEqual(offeredFeatures(offered).map((feature) => feature.id), ['spending', 'merch', 'goals', 'bucket_list', on])
    assert.deepEqual([on, off].map((id) => featureVisible(choicesAsOffered({ journal: true, studio: true }, offered), id)), [true, false])
    assert.deepEqual([on, off].map((id) => featureVisible(choicesAsOffered({}, offered), id)), [true, false])
  }
  assert.deepEqual(hiddenFeatures(choicesAsOffered({}, NEITHER), offeredFeatures(NEITHER)), [])
  const categories = [{ id: 'reminders' }, { id: 'bucket_list' }]
  assert.deepEqual(shownCategories(categories, { goals: false }), categories, 'Goals has no notification of its own')
  assert.deepEqual(shownCategories(categories, { bucket_list: false }), [{ id: 'reminders' }])
  // The same for what no member can hide: its notifications are offered while an administrator has it on.
  const more = [{ id: 'achievements' }, { id: 'festival_schedule' }, { id: 'reminders' }]
  assert.deepEqual([shownCategories(more, {}, ['badges']), shownCategories(more, {}, ['festival_mode'])].map((list) => list.map(({ id }) => id)), [['festival_schedule', 'reminders'], ['achievements', 'reminders']])
})

test('Profile: a hidden feature is in neither the tabs nor the list, and the others keep their order', async (t) => {
  assert.deepEqual(shownSections(NONE, []).map((section) => section.label), ['My Shows', 'Passport', 'Badges', 'Recap'])
  assert.deepEqual(shownSections({ goals: false }, []).map((section) => section.label), ['My Shows', 'Passport', 'Studio', 'Badges', 'Bucket list', 'Recap', 'Merch', 'Spending'], 'the bucket list stands without Goals')
  // Studio holds the Journal's cards, so there is one entry for both; without Studio the Journal has its own, as before.
  const middle = (choices) => shownSections(choices, []).map((section) => section.label).filter((label) => ['Journal', 'Studio'].includes(label))
  assert.deepEqual([middle({}), middle({ journal: false }), middle({ studio: false }), middle({ journal: false, studio: false })], [['Studio'], ['Studio'], ['Journal'], []])
  // Turned off by an administrator: gone whatever the member chose, and each by itself.
  const gone = ['spending', 'passport', 'badges', 'recap', 'studio', 'journal']
  assert.deepEqual(shownSections(choicesAsOffered({ spending: true }, gone), gone).map((section) => section.label), ['My Shows', 'Goals', 'Bucket list', 'Merch'])
  await mount(t, async () => ({ default: () => createElement(FeatureVisibilityProvider, { initial: NONE, off: [] }, createElement(ProfileTabs, { preview: { activePath: '/profile', onSelect() {} } })) }), {}, async (view) => {
    assert.deepEqual([...view.container.querySelectorAll('nav[aria-label="Profile"] a')].map((tab) => tab.textContent), ['My Shows', 'Passport', 'Badges', 'Recap'])
  })
  await mount(t, as(NONE, 'app/profile/ProfilePage.tsx'), { '/api/my-shows': json({ upcoming: [], past: [night()] }) }, async (view) => {
    assert.deepEqual([...view.container.querySelectorAll('nav[aria-label="Profile sections"] a')].map((row) => row.getAttribute('href')), ['/profile/passport', '/profile/badges', '/profile/recap'])
  })
})

test('My Shows: the same page with and without Spending and Merch; an opened night only loses their parts and asks for no amount', async (t) => {
  for (const [choices, spending, merch] of [[{}, true, true], [{ spending: false }, false, true], [NONE, false, false]]) {
    await mount(t, as(choices, 'app/profile/ProfilePage.tsx'), {
      '/api/my-shows': json({ upcoming: [], past: [night()] }), [`/api/shows/${id(1)}/costs`]: json({ costs: [] }),
    }, async (view) => {
      assert.match(view.text(), /Sample Night.*First time seeing Sample Act/)
      await view.click('Sample Night')
      const inside = view.container.querySelector('.night-inside')
      assert.equal(/Your expenses/.test(inside.textContent), spending)
      assert.equal(/Add merch/.test(inside.textContent), merch)
      assert.ok(inside.querySelector('a[href="/shows/sample-night"]'), 'the show page is always there')
      assert.equal(view.requests.some((path) => /costs|expense-visibility/.test(path)), spending)
      assert.ok(![...inside.querySelectorAll('section, h4')].some((part) => part.textContent.trim() === ''), 'no empty part or heading')
    })
  }
})

test('an old link to a hidden feature says so and offers it back; opening it turns nothing on', async (t) => {
  for (const { id: feature, label } of FEATURES) {
    const saves = []
    const Host = () => createElement(FeatureVisibilityProvider, { initial: NONE, off: [] }, createElement(FeaturePage, { feature }, createElement('p', null, 'the page itself')))
    await mount(t, async () => ({ default: Host }), {
      '/api/profile/features': (init) => { saves.push([init.method, JSON.parse(init.body)]); return json({ features: { ...NONE, [feature]: true } }) },
    }, async (view) => {
      assert.equal(view.container.querySelector('h1').textContent, label)
      assert.match(view.text(), /You’ve hidden/)
      assert.ok(view.text().includes(keptWhileHidden(feature)))
      assert.doesNotMatch(view.text(), /the page itself/)
      assert.deepEqual(saves, [])
      await act(async () => { [...view.container.querySelectorAll('button')].find((button) => /^Show .* again$/.test(button.textContent)).click() })
      await view.settle()
      assert.deepEqual(saves, [['PATCH', { feature, visible: true }]])
      assert.match(view.text(), /the page itself/)
    })
  }
})

test('a page whose feature an administrator turned off says so and what is kept, draws nothing of it, and offers no switch', async (t) => {
  for (const [feature, label, home] of [['goals', 'Goals', '/profile'], ['recap', 'Recap', '/profile'], ['passport', 'Passport', '/profile'], ['badges', 'Badges', '/profile'], ['concert_day', 'Concert Day', '/shows'], ['festival_mode', 'Festival Mode', '/shows']]) {
    const Host = () => createElement(FeatureVisibilityProvider, { initial: { goals: true }, off: [feature] }, createElement(FeaturePage, { feature }, createElement('p', null, 'the page itself')))
    await mount(t, async () => ({ default: Host }), {}, async (view) => {
      assert.equal(view.container.querySelector('h1').textContent, label)
      assert.match(view.text(), new RegExp(`${label} (is|are) currently unavailable`))
      assert.match(view.text(), /saved|nothing is (lost|deleted)/i)
      assert.doesNotMatch(view.text(), /the page itself|again$/)
      assert.ok(view.container.querySelector(`a[href="${home}"]`), 'a way on')
      assert.equal(view.container.querySelector('.state-panel button, [role="switch"]'), null, 'nothing to press that cannot work')
      assert.deepEqual(view.requests, [], 'nothing of it is asked for')
    })
  }
})

test('every page of an optional feature is wrapped, and the wrapper names the feature the menu does', () => {
  const studio = ['stubs/new', 'stubs/[id]', 'festivals/new', 'festivals/[id]'].map((path) => ({ href: `/profile/studio/${path}`, feature: 'studio' }))
  const elsewhere = [['shows/[id]/day', 'concert_day'], ['series/[id]/festival', 'festival_mode'], ['companion', 'concert_day']].map(([path, feature]) => ({ href: `/${path}`, feature }))
  for (const { href, feature, available } of [...PROFILE_SECTIONS, ...studio, ...elsewhere]) {
    const source = readFileSync(new URL(`app${href}/page.tsx`, root), 'utf8')
    assert.equal(/<FeaturePage feature="(\w+)"/.exec(source)?.[1], feature ?? available, href)
  }
})

const settings = async (choices) => { window.history.replaceState(null, '', '/profile/settings/features'); return as(choices, 'components/settings/SettingsWorkspace.tsx')() }
const flip = async (view, label) => { await act(async () => { view.container.querySelector(`[role="switch"][aria-label="${label}"]`).click() }); await view.settle() }
const sections = { spending: { shows: 28, festivals: 1 }, merch: { items: 1, image: null }, goals: { count: 2, reached: 0, next: null }, bucketList: { open: 5, seen: 3, image: null, next: null } }

test('Settings, Features: a switch saves one feature and the Profile preview follows; a row says what is kept; a failed save goes back', async (t) => {
  const saves = []
  let refuse = false
  await mount(t, () => settings({ merch: false }), {
    '/api/profile/overview': json({ figures: null, sections }),
    '/api/profile/features': (init) => { const { feature, visible } = JSON.parse(init.body); saves.push([feature, visible]); return refuse ? failure() : json({ features: { [feature]: visible } }) },
  }, async (view) => {
    const preview = () => [...view.container.querySelectorAll('.feature-preview li')].map((item) => item.textContent)
    const checked = (label) => view.container.querySelector(`[role="switch"][aria-label="${label}"]`).getAttribute('aria-checked')
    assert.ok(!preview().includes('Merch'))
    assert.match(view.text(), /Your 1 item and their photos are kept\./)
    await flip(view, 'Show Spending')
    assert.deepEqual(saves, [['spending', false]])
    assert.ok(!preview().includes('Spending'))
    assert.match(view.text(), /Your expenses for 28 shows and 1 festival are kept\./)
    refuse = true
    await flip(view, 'Show Goals')
    assert.match(view.text(), /could not be saved/)
    assert.equal(checked('Show Goals'), 'true')
    assert.ok(preview().includes('Goals'))
    assert.equal(checked('Show Spending'), 'false', 'the other choice stays')
  })
})

test('Settings, Features: hiding the bucket list asks first: alerts pause, and the goal that counts it goes on', async (t) => {
  const saves = []
  await mount(t, () => settings({}), {
    '/api/profile/overview': json({ figures: null, sections }),
    '/api/goals': json({ goals: [{ id: id(9), kind: 'bucket_list', target: 4, current: 3, artist_id: null, artist_name: null, period_kind: 'lifetime', period_start: null, period_end: null, state: 'active', reached: false }] }),
    '/api/profile/features': (init) => { const { feature, visible } = JSON.parse(init.body); saves.push([feature, visible]); return json({ features: { [feature]: visible } }) },
  }, async (view) => {
    const doc = view.window.document
    const press = async (label) => { await act(async () => { [...doc.querySelectorAll('[role="alertdialog"] button, [role="dialog"] button')].find((button) => button.textContent.trim() === label).click() }); await view.settle() }
    await flip(view, 'Show Bucket list')
    assert.match(doc.body.textContent, /Hide your bucket list\?.*Its alerts pause.*Your artists and your alert choices are kept.*Your goal “[^”]*bucket list[^”]*” stays and keeps counting/)
    assert.deepEqual(saves, [])
    await press('Cancel')
    assert.deepEqual(saves, [])
    await flip(view, 'Show Bucket list')
    await press('Hide bucket list')
    assert.deepEqual(saves, [['bucket_list', false]])
    assert.match(view.text(), /Your 8 artists are kept\. Alerts are paused/)
    await flip(view, 'Show Bucket list')
    assert.deepEqual(saves.at(-1), ['bucket_list', true], 'showing it again asks nothing')
  })
})

test('one place decides: the stored choices are read with the account only, and no route, policy or access check asks for them', () => {
  const uses = []
  for (const dir of ['app', 'components', 'lib', 'proxy.ts']) {
    const files = dir.endsWith('.ts') ? [dir] : readdirSync(new URL(`${dir}/`, root), { recursive: true }).map((name) => `${dir}/${String(name).replaceAll('\\', '/')}`).filter((name) => /\.tsx?$/.test(name))
    for (const file of files) if (/feature_visibility/.test(readFileSync(new URL(file, root), 'utf8').replace(/^\s*(\*|\/\/).*$/gm, ''))) uses.push(file)
  }
  // The personal export lists the member's own choices; it leaves nothing out because of them.
  assert.deepEqual(uses.sort(), ['app/api/profile/features/route.ts', 'lib/auth/account.ts', 'lib/own-account.ts', 'lib/personal-export/sections/settings.server.ts'])
  for (const name of readdirSync(new URL('app/api/', root), { recursive: true }).map(String).filter((file) => file.endsWith('route.ts') && !/profile[\\/]features/.test(file))) {
    assert.doesNotMatch(readFileSync(new URL(`app/api/${name.replaceAll('\\', '/')}`, root), 'utf8'), /lib\/features|featureVisible/, name)
  }
})

test('the preview\'s label keeps 4.5:1 on its tint in every theme', () => {
  const css = readFileSync(new URL('../../components/settings/settings.css', import.meta.url), 'utf8')
  const share = Number(css.match(/\.feature-preview \{[^}]*color-mix\(in srgb, var\(--primary\) (\d+)%, var\(--muted\)\)/)[1]) / 100
  assert.match(css, /\.feature-preview \.settings-item-label \{ color: var\(--foreground\); \}/)
  const channels = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16))
  const light = (rgb) => rgb.map((c) => c / 255).map((c) => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
    .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0)
  for (const id of Object.keys(themeRegistry)) for (const mode of ['light', 'dark']) {
    const { primary, raised, foreground } = resolvePalette(id, mode)
    const [text, tint] = [light(channels(foreground)), light(channels(raised).map((c, i) => channels(primary)[i] * share + c * (1 - share)))]
    const ratio = (Math.max(text, tint) + 0.05) / (Math.min(text, tint) + 0.05)
    assert.ok(ratio >= 4.5, `${id} ${mode}: ${ratio.toFixed(2)}`)
  }
})

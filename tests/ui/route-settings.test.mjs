// Settings and Account: category routes, the administration directory, drafts and confirmations, registration tabs and account editing.
// Rendered with the shared jsdom harness (tests/helpers/ui/route-harness.mjs): real pages, stubbed fetch, no network.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { act, createElement } from 'react'
import { root, json, mount, failure, page, alertText, adminPage, memberProfile, adminProfile, delegateProfile, type } from '../helpers/ui/route-harness.mjs'

const settingsPage = async () => { if (window.location.pathname === '/') window.history.replaceState(null, '', '/profile/settings'); return page('components/settings/SettingsWorkspace.tsx')() }

const settingsRoutes = (who) => ({ '/api/profile': json(who), '/api/corrections': json({ corrections: [] }), '/api/admin/corrections': json({ kinds: ['show'], total: 0, open: 0, corrections: [] }), '/api/profile/expense-visibility': json({ show_expenses_by_default: false }), '/api/profile/attendance-name-sharing': json({ share_attendance_names: true }) })

const registrationTabsPath = 'app/profile/settings/registration/RegistrationMembersTabs.tsx'

// MAINT-22 (22E): grouped as Content management, Community and System, in that order.
const adminHrefs = ['/profile/settings/admin/corrections', '/profile/settings/admin/shows', '/profile/settings/admin/artists', '/profile/settings/admin/releases', '/profile/settings/admin/venues', '/profile/settings/admin/groups', '/profile/settings/admin/bulk-importer', '/profile/settings/admin/registration', '/profile/settings/admin/access', '/profile/settings/admin/explore', '/profile/settings/admin/studio', '/profile/settings/admin/badges', '/profile/settings/admin/integrations', '/profile/settings/admin/data', '/profile/settings/admin/infrastructure', '/profile/settings/admin/audit']

const categoryLinks = (view) => [...view.container.querySelectorAll('.settings-nav-link')].map((link) => link.dataset.section)

const visibleHeadings = (view) => [...view.container.querySelectorAll('h2')].filter((heading) => !heading.closest('[hidden]')).map((heading) => heading.textContent)

const adminLinks = (view) => [...view.container.querySelectorAll('a')].map((link) => link.getAttribute('href')).filter((href) => adminHrefs.includes(href))

async function follow(view, selector) {
  const link = view.window.document.querySelector(selector)
  assert.ok(link, 'no link ' + selector)
  await act(async () => { link.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })) })
  await view.settle()
}

const category = (id) => `.settings-nav-link[data-section="${id}"]`

/** Back to the Board, as its title bar leads, and into a section from its tile. */
const board = (view) => go(view, '')
async function open(view, id) {
  await board(view)
  await follow(view, category(id))
}

async function go(view, query) {
  await act(async () => { view.window.history.pushState(null, '', '/profile/settings' + query) })
  await view.settle()
}

test('Settings: each category has a canonical path and the base route is the Board', async (t) => {
  await mount(t, settingsPage, settingsRoutes(memberProfile), async (view) => {
    assert.deepEqual(categoryLinks(view), ['account', 'appearance', 'notifications', 'privacy', 'calendar', 'offline', 'features'])
    assert.equal(view.container.querySelector('.settings').dataset.view, 'board')
    for (const [id, title] of [['appearance', 'Appearance'], ['privacy', 'Privacy'], ['account', 'Account']]) {
      await open(view, id)
      assert.equal(view.window.location.pathname, '/profile/settings/' + id)
      assert.equal(view.container.querySelector('.settings').dataset.view, 'section')
      assert.deepEqual(visibleHeadings(view), [title])
      assert.deepEqual(categoryLinks(view), [], 'a section is a page of its own')
      await board(view)
      assert.equal(view.window.document.activeElement, view.container.querySelector(category(id)), 'focus is back on its tile')
    }

    await go(view, '/privacy')
    assert.deepEqual(visibleHeadings(view), ['Privacy'])
    assert.match(view.text(), /Expense visibility.*Your amounts stay hidden until you choose Reveal on a page.*Other members never see your expenses/)
  })
})

test('Settings: Privacy keeps the member\'s name out of shared shows when they choose, and says when it could not save', async (t) => {
  const saves = []
  let refuse = false
  const routes = {
    ...settingsRoutes(memberProfile),
    '/api/profile/attendance-name-sharing': (init) => {
      if (!init?.method) return json({ share_attendance_names: true })
      saves.push(JSON.parse(init.body))
      return refuse ? json({ error: 'no' }, 503) : json({ share_attendance_names: JSON.parse(init.body).share_attendance_names })
    },
  }
  await mount(t, async () => { window.history.replaceState(null, '', '/profile/settings/privacy'); return settingsPage() }, routes, async (view) => {
    assert.match(view.text(), /Your name on show artwork and Discord reminders.*Your first name can appear on shared show artwork and in Discord reminders when you are Going or went\. One choice covers both\./)
    assert.match(view.text(), /Your RSVP stays visible to members inside Show Tracker either way\./)
    const choose = async (label) => {
      const radio = [...view.container.querySelectorAll('input[type="radio"]')].find((input) => input.closest('label')?.textContent.includes(label))
      assert.ok(radio, label)
      await act(async () => { radio.click() })
      await view.settle()
    }
    await choose('Keep my name out')
    assert.deepEqual(saves, [{ share_attendance_names: false }])
    assert.match(view.text(), /Your name stays off show artwork and Discord reminders, even when you are Going\./)
    refuse = true
    await choose('Include my name')
    assert.match(view.text(), /Your preference could not be saved\. Try again\./)
    assert.match(view.text(), /Your name stays off show artwork/, 'the shown choice goes back to what is saved')
  })
})

const titleBar = (view) => ({
  title: view.container.querySelector('h1 .profile-title-narrow')?.textContent ?? view.container.querySelector('h1').textContent,
  back: [...view.container.querySelectorAll('a.profile-back')].filter((link) => !link.closest('.profile-back-wide')).map((link) => [link.getAttribute('aria-label'), link.getAttribute('href')]),
})

test('Settings: on a phone one title bar names each page and leads to the page it belongs to', async (t) => {
  const { administrationSections, settingsHref, settingsSections } = await import(new URL('lib/settings-sections.ts', root).href)
  await mount(t, settingsPage, settingsRoutes(adminProfile), async (view) => {
    assert.deepEqual(titleBar(view), { title: 'Settings', back: [['Back to Profile', '/profile']] })
    for (const [sections, back] of [[settingsSections, ['Back to Settings', '/profile/settings']], [administrationSections, ['Back to Administration', '/profile/settings/admin']]]) {
      for (const { id, label } of sections) {
        await act(async () => { view.window.history.pushState(null, '', settingsHref(id)) })
        await view.settle()
        assert.deepEqual(titleBar(view), { title: label, back: [back] })
        assert.equal(view.container.querySelectorAll('h1').length, 1)
        assert.equal(view.window.document.activeElement, view.container.querySelector('h1'), 'focus is on the heading that is shown')
      }
    }
    assert.doesNotMatch(view.text(), /All settings/)
  })
})

test('Settings: Back is the browser\'s own only where the parent is the entry before it, and never answers the unsaved question', async (t) => {
  const { BackToParent } = await import(new URL('components/profile/BackToParent.tsx', root).href)
  const { useRouter } = await import('next/navigation')
  let prevent = false
  const opened = (path, origin, props) => async () => {
    window.history.replaceState(null, '', path)
    window.sessionStorage.setItem('show-tracker-return-origins', JSON.stringify(origin ? { [path]: origin } : {}))
    window.addEventListener('click', (event) => { if (prevent) event.preventDefault() }, true)
    return { default: function Opened() {
      useRouter().back = () => { backs += 1 }
      return createElement(BackToParent, props)
    } }
  }
  let backs = 0
  const press = async (view) => {
    const event = new view.window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })
    await act(async () => { view.container.querySelector('a').dispatchEvent(event) })
    const count = backs
    backs = 0
    return count
  }
  const settings = { href: '/profile/settings', label: 'Settings' }
  await mount(t, opened('/profile/settings/privacy', '/profile/settings', settings), {}, async (view) => {
    assert.equal(await press(view), 1, 'opened from Settings')
    prevent = true
    assert.equal(await press(view), 0, 'the question about unsaved changes is open')
    prevent = false
  })
  await mount(t, opened('/profile/settings/privacy', null, settings), {}, async (view) => assert.equal(await press(view), 0, 'a shared address opens Settings'))
  await mount(t, opened('/profile/settings/privacy', '/shows', settings), {}, async (view) => assert.equal(await press(view), 0, 'opened from another page'))
  await mount(t, opened('/profile/settings/admin/registration', '/profile/settings/admin', { href: '/profile/settings/admin', label: 'Administration', ownHistory: true }), {},
    async (view) => assert.equal(await press(view), 0, 'its tabs are entries of their own'))
})

test('Settings: a page\'s actions stand in the title bar on phones and beside its heading from 760px, as one element', async (t) => {
  const Workspace = async () => {
    window.history.replaceState(null, '', '/profile/settings/admin/venues')
    const { AdminWorkspaceLayout, AdminPageActions } = await import(new URL('components/AdminWorkspace.tsx', root).href)
    const Settings = (await settingsPage()).default
    return { default: () => createElement(Settings, null, createElement(AdminWorkspaceLayout, { section: 'venue-management', title: 'Venue Management' },
      createElement(AdminPageActions, null, createElement('input', { id: 'sample-action' })))) }
  }
  await mount(t, Workspace, settingsRoutes(adminProfile), async (view) => {
    const action = view.container.querySelector('#sample-action')
    action.value = 'kept'
    for (const width of [390, 1440, 390]) {
      await view.resize(width)
      assert.equal(view.container.querySelectorAll('#sample-action').length, 1)
      assert.equal(view.container.querySelector('#sample-action'), action, `${width}px: the same element`)
      assert.equal(action.value, 'kept')
      assert.equal(Boolean(action.closest('.profile-title-bar')), width < 760, `${width}px`)
    }
  })
})

test('Settings: a saved #appearance link opens Appearance', async (t) => {
  const bookmarked = async () => {
    window.history.replaceState(null, '', '/profile/settings#appearance')
    return settingsPage()
  }
  await mount(t, bookmarked, settingsRoutes(memberProfile), async (view) => {
    assert.equal(view.window.location.pathname, '/profile/settings/appearance')
    assert.deepEqual(visibleHeadings(view), ['Appearance'])
  })
})

test('Settings: the canonical Account includes identity, read-only community rows, visibility and sign out', async (t) => {
  await mount(t, async () => {
    window.history.replaceState(null, '', '/profile/settings/account')
    return settingsPage()
  }, settingsRoutes(memberProfile), async (view) => {
    assert.equal(view.window.location.pathname, '/profile/settings/account')
    assert.deepEqual(visibleHeadings(view), ['Account'])
    assert.ok(!view.has('#settings-bio'))
    assert.match(view.text(), /@fixture/)
    assert.match(view.text(), /Synthetic bio/)
    assert.match(view.text(), /Fixture Member/)
    assert.match(view.text(), /never your email, tickets or expenses/)
    assert.doesNotMatch(view.text(), /Your name and photo are changed under/)
    for (const label of ['Edit profile', 'Edit username', 'Edit bio', 'Sign out']) {
      assert.ok([...view.container.querySelectorAll('button')].some((button) => (button.getAttribute('aria-label') ?? button.textContent.trim()) === label), label)
    }
    assert.ok(view.has('a[href="/member/fixture"]'))
    const account = view.container.querySelector('.settings-card')
    assert.ok(account.querySelector('.settings-account-group').compareDocumentPosition(account.querySelector('.settings-signout')) & view.window.Node.DOCUMENT_POSITION_FOLLOWING)
  })
})

test('Integrated administration pages authorize on the server before returning management components', async () => {
  for (const path of ['app/profile/settings/admin/page.tsx', 'app/profile/settings/admin/registration/page.tsx', 'app/profile/settings/admin/invitations/page.tsx', 'app/profile/settings/admin/badges/page.tsx', 'app/profile/settings/admin/bulk-importer/page.tsx', 'app/profile/settings/admin/artists/page.tsx', 'app/profile/settings/admin/groups/page.tsx', 'app/profile/settings/admin/audit/page.tsx', 'app/profile/settings/admin/shows/page.tsx', 'app/profile/settings/admin/venues/page.tsx', 'app/profile/settings/admin/integrations/page.tsx', 'app/profile/settings/admin/data/page.tsx', 'app/profile/settings/admin/infrastructure/page.tsx', 'app/profile/settings/registration/page.tsx', 'app/profile/invitations/admin/page.tsx', 'app/profile/badges/admin/page.tsx']) {
    const Page = (await import(new URL(path, root).href)).default
    for (const status of [401, 403]) {
      globalThis.routeStatesAccess = { ok: false, response: { status } }
      await assert.rejects(() => Page({ searchParams: Promise.resolve({}) }), /redirect/)
    }
  }
  delete globalThis.routeStatesAccess
})

test('Administration has its own heading, a sidebar with nothing of the member\'s Settings, and a way back to the Board, also on direct entry', async (t) => {
  for (const [file, id, label, api, data] of [
    [registrationTabsPath, 'registration', 'Registration & Members', '/api/invitations/admin', { invitations: [] }],
    ['app/profile/badges/admin/BadgesAdmin.tsx', 'secret-badges', 'Secret Badges', '/api/badges/admin', { definitions: [] }],
  ]) {
    await mount(t, adminPage(file), { '/api/profile': json(adminProfile), [api]: json(data) }, async (view) => {
      assert.equal(view.container.querySelectorAll('main#main-content').length, 1)
      assert.ok(!view.has('nav[aria-label="Profile"]'), 'Settings is not one of the Profile sections (FT-0374)')
      assert.equal(view.container.querySelector('h1 .profile-title-wide').textContent, 'Administration')
      assert.equal(view.container.querySelector('h1 .profile-title-narrow').textContent, label, 'the phone title bar names the page')
      assert.equal(view.container.querySelector(`${category(id)}[aria-current="page"]`)?.textContent, label)
      assert.ok(!view.has(category('invitations')))
      const sidebar = view.container.querySelector('.settings-nav nav[aria-label="Administration"]')
      assert.deepEqual([...sidebar.querySelectorAll('.settings-admin-group-label')].map((group) => group.textContent), ['Content management', 'Community', 'System'])
      assert.deepEqual([...sidebar.querySelectorAll('a')].map((link) => link.getAttribute('href')), adminHrefs)
      assert.equal(sidebar.querySelectorAll('button').length, 0, 'nothing to unfold')
      assert.equal(view.container.querySelector('.profile-back-wide a[aria-label="Back to Settings"]').getAttribute('href'), '/profile/settings')
      assert.equal(view.container.querySelector('.profile-back-narrow a[aria-label="Back to Administration"]').getAttribute('href'), '/profile/settings/admin')
    }, {}, 1440)
    // Member/signed-out denial is exercised against the actual server leaves above. Mounting their raw
    // client content bypasses that boundary and would not represent an application entry point.
  }
})

test('Registration & Members shares invitation counts, keeps the signup link across tabs and honors old member bookmarks', async (t) => {
  const invitation = { id: 'fixture-invite', email: 'example@example.invalid', status: 'pending', created_at: '2026-12-04T00:00:00Z', expires_at: '2026-12-11T00:00:00Z', note: null }
  const load = (init) => init?.method === 'POST' ? json({ invitation, signupUrl: '/auth/signup?token=fixture' }, 201) : json({ invitations: [invitation] })
  const routes = { ...settingsRoutes(adminProfile), '/api/invitations/admin': load }

  await mount(t, adminPage(registrationTabsPath, ''), routes, async (view) => {
    const selectedTab = () => view.container.querySelector('[role="tab"][aria-selected="true"]')?.textContent
    const openTab = async (name) => {
      const tab = [...view.container.querySelectorAll('[role="tab"]')].find((item) => item.textContent === name)
      await act(async () => tab.dispatchEvent(new view.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
    }
    assert.equal(selectedTab(), 'Overview')
    assert.match(view.text(), /Members3Invitations1Pending invitations1/)
    await view.click('Invite a member')
    assert.equal(view.window.location.search, '?tab=invitations')
    assert.equal(selectedTab(), 'Invitations')
    // MAINT-19D: the Overview shortcut opens the Invitations tab with its Invite member dialog, focused on Email.
    const dialog = () => view.window.document.querySelector('[role="dialog"]')
    const clickInDialog = async (label) => {
      const button = [...(dialog()?.querySelectorAll('button') ?? [])].find((candidate) => candidate.textContent.trim() === label)
      assert.ok(button, `no "${label}" button in the dialog`)
      await act(async () => { button.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })) })
      await view.settle()
    }
    assert.match(dialog()?.textContent ?? '', /Invite a member/)
    assert.equal(view.window.document.activeElement?.getAttribute('name'), 'email')
    await type(view, dialog().querySelector('input[name="email"]'), invitation.email)
    await clickInDialog('Create invitation')
    assert.match(dialog()?.textContent ?? '', /Invitation ready/)
    assert.match(dialog()?.querySelector('input[readonly]')?.value ?? '', /\/auth\/signup\?token=fixture$/)
    await clickInDialog('Done')
    assert.equal(dialog(), null)
    const signupLink = () => view.container.querySelector('input[readonly]')
    assert.match(signupLink()?.value ?? '', /\/auth\/signup\?token=fixture$/, 'the link stays available on the Invitations tab after the dialog closes')
    await openTab('Members')
    assert.equal(view.window.location.search, '?tab=members')
    assert.equal(selectedTab(), 'Members')
    assert.equal(signupLink()?.closest('[role="tabpanel"]').hidden, true)
    await openTab('Invitations')
    assert.equal(selectedTab(), 'Invitations')
    assert.match(signupLink()?.value ?? '', /\/auth\/signup\?token=fixture$/)
  })

  await mount(t, adminPage(registrationTabsPath, '#members'), routes, async (view) => {
    assert.equal(view.window.location.search, '?tab=members')
    assert.equal(view.container.querySelector('[role="tab"][aria-selected="true"]')?.textContent, 'Members')
  })

  await mount(t, adminPage(registrationTabsPath, ''), routes, async (view) => {
    await act(async () => {
      view.window.history.replaceState(null, '', '#members')
      view.window.dispatchEvent(new view.window.Event('hashchange'))
    })
    assert.equal(view.window.location.search, '?tab=members')
  })
})

test('Settings: Administration is one entry that closes the Board for administrators, with its directory on a phone and its sidebar beside a page', async (t) => {
  for (const who of [adminProfile, memberProfile]) {
    await mount(t, settingsPage, settingsRoutes(who), async (view) => {
      const shell = view.container.querySelector('.settings')
      const profileReads = view.requests.filter((url) => url === '/api/profile').length
      for (const width of [320, 390, 759, 760, 1440, 390]) {
        await view.resize(width)
        assert.equal(view.container.querySelectorAll(category('administration')).length, who.is_admin ? 1 : 0, `${width}px entry`)
        if (who.is_admin) assert.ok(view.container.querySelector('.settings-board').lastElementChild.matches(category('administration')), 'after every other tile')
        else assert.doesNotMatch(view.container.querySelector('.settings-board').textContent, /Administration/)
        assert.equal(view.container.querySelectorAll('.settings-nav').length, 0, 'the Board has no sidebar')
        assert.deepEqual(adminLinks(view), [])
        assert.equal(view.container.querySelector('.settings'), shell, 'resize retains the workspace')
      }
      assert.equal(view.requests.filter((url) => url === '/api/profile').length, profileReads)
      if (who.is_admin) {
        await follow(view, category('administration'))
        assert.equal(view.window.location.pathname, '/profile/settings/admin')
        assert.equal(view.container.querySelectorAll('.settings-rows > li').length, adminHrefs.length)
        assert.equal(view.container.querySelector('a.profile-back').getAttribute('href'), '/profile/settings')
        assert.equal(view.container.querySelectorAll('.settings-nav').length, 0, 'the directory is the navigation here')
        await view.resize(760)
        assert.equal(view.window.location.pathname, adminHrefs[0], 'beside the sidebar it opens on its first page')
        assert.deepEqual([...view.container.querySelectorAll('.settings-nav a')].map((link) => link.getAttribute('href')), adminHrefs, 'administration only')
        await follow(view, category('show-management'))
        assert.equal(view.window.location.pathname, '/profile/settings/admin/shows')
        assert.equal(view.container.querySelector(`${category('show-management')}`).getAttribute('aria-current'), 'page')
      }
    })
  }
})

test('Settings: a member who may administer one thing has a tile of that name straight to it, and nothing of the rest (V2.3.6)', async (t) => {
  await mount(t, settingsPage, settingsRoutes(delegateProfile('badges.manage')), async (view) => {
    for (const width of [390, 1440]) {
      await view.resize(width)
      assert.equal(view.container.querySelectorAll(category('administration')).length, 0, `${width}px: no tile for a directory`)
      assert.match(view.container.querySelector(`.settings-board-admin${category('secret-badges')}`).textContent, /^Secret Badges/)
      await follow(view, category('secret-badges'))
      assert.equal(view.window.location.pathname, '/profile/settings/admin/badges', `${width}px: straight there`)
      assert.deepEqual(adminLinks(view).filter((href) => href !== '/profile/settings/admin/badges'), [], 'no other entry is named')
      assert.equal(view.container.querySelector('a.profile-back')?.getAttribute('href'), '/profile/settings')
      for (const other of ['/admin/shows', '/admin/audit', '/admin/registration']) {
        await go(view, other)
        assert.equal(view.window.location.pathname, '/profile/settings', `${other} leads back`)
      }
      await go(view, '/admin')
      assert.equal(view.window.location.pathname, '/profile/settings/admin/badges', 'a directory of one entry says nothing')
      await board(view)
      assert.equal(view.window.document.activeElement, view.container.querySelector(category('secret-badges')), 'focus is back on the tile')
    }
  }, {}, 390)
})

test('Administration on a computer opens on its first page: the phone\'s directory is never on the way there', async (t) => {
  await mount(t, settingsPage, settingsRoutes(adminProfile), async (view) => {
    const visited = []
    for (const method of ['pushState', 'replaceState']) {
      const original = view.window.history[method].bind(view.window.history)
      view.window.history[method] = (state, title, url) => { if (url) visited.push(new URL(url, view.window.location.href).pathname); return original(state, title, url) }
    }
    await follow(view, category('administration'))
    assert.equal(view.window.location.pathname, adminHrefs[0], 'Corrections, the first of the sidebar')
    assert.ok(!visited.includes('/profile/settings/admin'), visited.join(', '))
  }, {}, 1440)
  const css = await readFile(new URL('components/settings/settings.css', root), 'utf8')
  const wide = css.slice(css.indexOf('/* ---- Sidebar layout ---- */'))
  assert.match(wide, /^[^@]*@media \(min-width: 760px\) \{[\s\S]*?\.settings-content\[data-section='administration'\] \{ visibility: hidden; \}/, 'its own address does not show it either')
})

test('Administration: the server sends the sidebar with the page, and names nothing of it before the role is known', async (t) => {
  await mount(t, settingsPage, settingsRoutes(adminProfile), async (view) => {
    const { renderToString } = await import('react-dom/server')
    const { PageAnswersProvider } = await import(new URL('lib/page-answers.tsx', root).href)
    const Workspace = (await page('components/settings/SettingsWorkspace.tsx')()).default
    const drawn = (path, who) => {
      view.window.history.replaceState(null, '', path)
      const holder = view.window.document.createElement('div')
      holder.innerHTML = renderToString(createElement(PageAnswersProvider, { member: 'ann', at: Date.now(), phone: false, answers: who ? { '/api/profile': JSON.stringify(who) } : {} }, createElement(Workspace)))
      return { links: [...holder.querySelectorAll('.settings-nav a')].map((link) => link.getAttribute('href')), place: holder.querySelectorAll('.settings-nav').length, text: holder.textContent }
    }
    for (const path of ['/profile/settings/admin', '/profile/settings/admin/venues']) {
      assert.deepEqual(drawn(path, adminProfile).links, adminHrefs, path)
      assert.deepEqual([drawn(path, memberProfile).links, drawn(path, memberProfile).place], [[], 0], path)
      const unknown = drawn(path, null)
      assert.deepEqual([unknown.links, unknown.place], [[], 1], 'its place is held')
      assert.doesNotMatch(unknown.text, /Audit Log|Data Management/)
    }
    assert.equal(drawn('/profile/settings', adminProfile).place, 0)
  }, {}, 1440)
})

test('Settings: Administration is listed and rendered for administrators only, also by direct URL', async (t) => {
  const direct = async () => {
    window.history.replaceState(null, '', '/profile/settings/admin')
    return settingsPage()
  }
  await mount(t, direct, settingsRoutes(memberProfile), async (view) => {
    assert.ok(!categoryLinks(view).includes('administration'))
    assert.equal(view.window.location.pathname, '/profile/settings', 'a member is returned to the Board')
    assert.deepEqual(adminLinks(view), [])
    assert.doesNotMatch(view.text(), /Registration settings|Secret [Bb]adges|Integrations & Jobs|Data Management/)
  })
  await mount(t, direct, settingsRoutes(adminProfile), async (view) => {
    assert.equal(view.window.location.pathname, '/profile/settings/admin')
    assert.ok(adminHrefs.every((href) => adminLinks(view).includes(href)))
  })
  // Nothing administrative appears while the role is unknown.
  await mount(t, direct, { '/api/profile': failure }, async (view) => {
    assert.deepEqual(adminLinks(view), [])
    assert.match(alertText(view), /Your profile could not be loaded/)
  })
})

test('Settings: unsaved Account edits survive switching categories and are confirmed before leaving', async (t) => {
  globalThis.routeStatesPushed = []
  await mount(t, settingsPage, settingsRoutes(memberProfile), async (view) => {
    const doc = view.window.document
    const bio = () => view.container.querySelector('#settings-bio')
    const marked = () => /Unsaved/.test(view.container.querySelector(category('account')).textContent)
    const leaving = () => /Discard unsaved changes/.test(doc.body.textContent)
    const press = async (label) => {
      const button = [...doc.querySelectorAll('button')].find((entry) => entry.textContent.trim() === label)
      await act(async () => { button.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })) })
      await view.settle()
    }
    assert.ok(!marked())
    await follow(view, category('account'))
    await view.click('Edit bio')
    await type(view, bio(), 'A draft that is not saved.')
    await board(view)
    assert.ok(marked())
    await follow(view, category('privacy'))
    await open(view, 'account')
    assert.equal(bio().value, 'A draft that is not saved.')
    assert.ok(!leaving(), 'switching categories never asks')

    await follow(view, 'a[href="/member/fixture"]')
    assert.ok(leaving())
    await press('Keep editing')
    assert.ok(!leaving())
    assert.equal(bio().value, 'A draft that is not saved.')
    assert.deepEqual(globalThis.routeStatesPushed.filter((path) => !path.startsWith('/profile/settings')), [])

    await follow(view, 'a[href="/member/fixture"]')
    await press('Discard changes')
    assert.deepEqual(globalThis.routeStatesPushed.filter((path) => !path.startsWith('/profile/settings')), ['/member/fixture'])

    await type(view, bio(), 'Synthetic bio.')
    await board(view)
    assert.ok(!marked(), 'typing back the saved value is not a change')
  })
  delete globalThis.routeStatesPushed
})

test('Account: drafts are protected before administration and sign-out; bio failure keeps input and successful retry clears the marker', async (t) => {
  let fail = true
  const writes = []
  const routes = { ...settingsRoutes(adminProfile), '/api/profile/bio': (init) => {
    writes.push(JSON.parse(init.body))
    return fail ? json({ error: 'Save refused' }, 500) : json({ bio: 'My saved bio.' })
  } }
  await mount(t, settingsPage, routes, async (view) => {
    await follow(view, category('account'))
    await view.click('Edit bio')
    await type(view, view.container.querySelector('#settings-bio'), 'My saved bio.')
    await follow(view, 'a[href="/member/fixture"]')
    assert.match(view.window.document.querySelector('[role="dialog"]').textContent, /Discard unsaved changes/)
    const keepEditing = async () => {
      const button = [...view.window.document.querySelectorAll('[role="dialog"] button')].find((entry) => entry.textContent.trim() === 'Keep editing')
      await act(async () => button.click())
      await view.settle()
    }
    await keepEditing()
    await view.click('Sign out')
    assert.match(view.window.document.querySelector('[role="dialog"]').textContent, /Discard changes and sign out/)
    await keepEditing()
    assert.equal(view.container.querySelector('#settings-bio').value, 'My saved bio.')
    await view.click('Save bio')
    assert.match(alertText(view), /Save refused/)
    assert.equal(view.container.querySelector('#settings-bio').value, 'My saved bio.')
    await board(view)
    assert.match(view.container.querySelector(category('account')).textContent, /Unsaved/)
    await follow(view, category('account'))
    fail = false
    await view.click('Save bio')
    assert.match(view.text(), /Bio saved/)
    await board(view)
    assert.doesNotMatch(view.container.querySelector(category('account')).textContent, /Unsaved/)
    assert.deepEqual(writes, [{ bio: 'My saved bio.' }, { bio: 'My saved bio.' }])
  })
})

test('Account: read-only rows show saved values or an empty bio, without editor controls or availability requests', async (t) => {
  for (const bio of ['Synthetic bio.', null]) {
    await mount(t, settingsPage, settingsRoutes({ ...memberProfile, bio }), async (view) => {
      assert.match(view.text(), /@fixture/)
      assert.ok(view.text().includes(bio ?? 'No bio added.'))
      assert.ok(!view.has('.settings-editor input, .settings-editor textarea, #settings-bio-count'))
      assert.ok(!view.requests.includes('/api/profile/username'))
      assert.ok(!view.has('button[aria-label="Save username"], button[aria-label="Save bio"]'))
      assert.match(view.text(), /Community profile.*Session/s)
      assert.doesNotMatch(view.text(), /Your sign-in on this device/)
    })
  }
})

test('Account: Edit focuses and prepopulates each control; Cancel discards only that draft, returns focus and never writes', async (t) => {
  await mount(t, settingsPage, settingsRoutes(memberProfile), async (view) => {
    await view.click('Edit username')
    const username = view.container.querySelector('.settings-editor input')
    assert.equal(username.value, 'fixture')
    assert.equal(view.window.document.activeElement, username)
    await type(view, username, 'username_draft')
    await view.click('Edit bio')
    const bio = view.container.querySelector('#settings-bio')
    assert.equal(bio.value, memberProfile.bio)
    assert.equal(view.window.document.activeElement, bio)
    await type(view, bio, 'Bio draft')
    await view.click('Cancel username editing')
    assert.equal(view.container.querySelector('#settings-bio').value, 'Bio draft')
    assert.equal(view.window.document.activeElement.getAttribute('aria-label'), 'Edit username')
    await view.click('Edit username')
    assert.equal(view.container.querySelector('.settings-editor input').value, 'fixture')
    await view.click('Cancel bio editing')
    assert.equal(view.window.document.activeElement.getAttribute('aria-label'), 'Edit bio')
    assert.ok(view.has('.settings-editor input'), 'the other editor remains open')
    await view.click('Edit bio')
    assert.equal(view.container.querySelector('#settings-bio').value, memberProfile.bio)
    assert.ok(!view.requests.includes('/api/profile/bio'), 'opening and cancelling do not save')
  })
})

test('Account: username validation and availability gate saving; failures retain both drafts and saving one returns only that row to read-only', async (t) => {
  let fail = true
  const writes = []
  await mount(t, settingsPage, {
    ...settingsRoutes(memberProfile),
    '/api/profile/username': (init, url) => {
      if (init?.method !== 'POST') return json({ status: url.searchParams.get('u') === 'taken_name' ? 'taken' : 'available', message: 'Availability checked.' })
      writes.push(JSON.parse(init.body))
      return fail ? json({ error: 'Username save failed' }, 500) : json({ username: 'new_fixture' })
    },
  }, async (view) => {
    await view.click('Edit username')
    const input = () => view.container.querySelector('.settings-editor input')
    const save = () => view.container.querySelector('button[aria-label="Save username"]')
    await type(view, input(), 'ab')
    assert.ok(save().disabled, 'too short')
    await type(view, input(), 'taken_name')
    await act(async () => new Promise((resolve) => setTimeout(resolve, 420)))
    assert.ok(save().disabled, 'taken')
    await type(view, input(), 'new_fixture')
    await act(async () => new Promise((resolve) => setTimeout(resolve, 420)))
    assert.ok(!save().disabled, 'available')
    await view.click('Edit bio')
    await type(view, view.container.querySelector('#settings-bio'), 'Keep this other draft')
    await view.click('Save username')
    assert.match(alertText(view), /Username save failed/)
    assert.equal(input().value, 'new_fixture')
    assert.equal(view.container.querySelector('#settings-bio').value, 'Keep this other draft')
    fail = false
    await view.click('Save username')
    assert.ok(!input(), 'only the saved editor closes')
    assert.match(view.text(), /@new_fixture/)
    assert.ok(view.has('a[href="/member/new_fixture"]'))
    assert.equal(view.container.querySelector('#settings-bio').value, 'Keep this other draft')
    assert.match(view.container.querySelector(category('account')).textContent, /Unsaved/)
    assert.deepEqual(writes, [{ username: 'new_fixture' }, { username: 'new_fixture' }])
  })
})

test('Account: the bio limit blocks saving; an in-flight save cannot submit twice or cancel, then returns to the saved row', async (t) => {
  let release
  let writes = 0
  await mount(t, settingsPage, { ...settingsRoutes(memberProfile), '/api/profile/bio': () => {
    writes++
    return new Promise((resolve) => { release = () => resolve(json({ bio: 'Saved once' })) })
  } }, async (view) => {
    await view.click('Edit bio')
    const bio = view.container.querySelector('#settings-bio')
    await type(view, bio, 'x'.repeat(281))
    assert.equal(bio.getAttribute('aria-invalid'), 'true')
    assert.ok(view.container.querySelector('button[aria-label="Save bio"]').disabled)
    assert.match(view.container.querySelector('#settings-bio-count').textContent, /281 \/ 280/)
    await type(view, bio, 'Saved once')
    const form = bio.closest('form')
    await act(async () => {
      for (let i = 0; i < 2; i++) form.dispatchEvent(new view.window.Event('submit', { bubbles: true, cancelable: true }))
    })
    assert.equal(writes, 1)
    assert.ok(view.container.querySelector('button[aria-label="Cancel bio editing"]').disabled)
    await act(async () => release())
    await view.settle()
    assert.ok(!view.has('#settings-bio'))
    assert.match(view.text(), /Saved once/)
    assert.doesNotMatch(view.container.querySelector(category('account')).textContent, /Unsaved/)
  })
})

test('Account: global sign-out decisions are confirmed explicitly and pending requests are cancelled on unmount', async (t) => {
  const { requestUnsavedExitDecision } = await import(new URL('lib/confirm-unsaved-exit.ts', root).href)
  await mount(t, settingsPage, settingsRoutes(memberProfile), async (view) => {
    assert.equal(requestUnsavedExitDecision(), null, 'clean Settings does not block sign-out')
    await view.click('Edit bio')
    await type(view, view.container.querySelector('#settings-bio'), 'Dirty draft')
    let decision
    await act(async () => { decision = requestUnsavedExitDecision() })
    const press = async (label) => {
      const button = [...view.window.document.querySelectorAll('[role="dialog"] button')].find((entry) => entry.textContent.trim() === label)
      await act(async () => button.click())
      await view.settle()
    }
    await press('Keep editing')
    assert.equal(await decision, false)
    assert.equal(view.container.querySelector('#settings-bio').value, 'Dirty draft')
    await act(async () => { decision = requestUnsavedExitDecision() })
    await press('Discard changes')
    assert.equal(await decision, true)
  })
  let outstanding
  await mount(t, settingsPage, settingsRoutes(memberProfile), async (view) => {
    await view.click('Edit bio')
    await type(view, view.container.querySelector('#settings-bio'), 'Dirty draft')
    await act(async () => { outstanding = requestUnsavedExitDecision() })
  })
  assert.equal(await outstanding, false, 'unmount never authorizes a pending sign-out')
})

test('Settings routes: canonical paths round-trip and legacy registration and invitation links reach the right tab', async () => {
  const { settingsHref, settingsSectionFromPath, settingsRedirectHref, registrationTabFromSearch, registrationTabHref } = await import(new URL('lib/settings-sections.ts', root).href)
  const mapping = [[null, '/profile/settings'], ['account', '/profile/settings/account'], ['appearance', '/profile/settings/appearance'], ['notifications', '/profile/settings/notifications'], ['privacy', '/profile/settings/privacy'], ['calendar', '/profile/settings/calendar'], ['offline', '/profile/settings/offline'], ['administration', '/profile/settings/admin'], ['registration', '/profile/settings/admin/registration'], ['secret-badges', '/profile/settings/admin/badges'], ['bulk-import', '/profile/settings/admin/bulk-importer'], ['artist-management', '/profile/settings/admin/artists'], ['release-management', '/profile/settings/admin/releases'], ['group-management', '/profile/settings/admin/groups'], ['audit-log', '/profile/settings/admin/audit'], ['show-management', '/profile/settings/admin/shows'], ['venue-management', '/profile/settings/admin/venues'], ['integrations', '/profile/settings/admin/integrations'], ['data-management', '/profile/settings/admin/data'], ['infrastructure', '/profile/settings/admin/infrastructure']]
  for (const [id, path] of mapping) {
    assert.equal(settingsHref(id), path)
    assert.equal(settingsSectionFromPath(path), id)
  }
  assert.equal(settingsSectionFromPath('/profile/settings/not-a-section'), undefined)
  assert.equal(settingsRedirectHref('registration', { section: 'administration', page: '2', filter: ['a', 'b'] }), '/profile/settings/admin/registration?page=2&filter=a&filter=b')
  assert.equal(registrationTabFromSearch({ page: '2' }), 'members')
  assert.equal(registrationTabFromSearch({ tab: 'unsupported', page: '2' }), 'overview')
  assert.equal(registrationTabHref('members', new URLSearchParams('tab=members&page=2'), 1), '/profile/settings/admin/registration?tab=members')
  assert.equal(registrationTabHref('overview', new URLSearchParams('tab=members&page=2&filter=a&filter=b')), '/profile/settings/admin/registration?filter=a&filter=b')
  const Base = (await import(new URL('app/profile/settings/page.tsx', root).href)).default
  assert.equal(await Base({ searchParams: Promise.resolve({}) }), null)
  for (const [section, target] of [['account', 'account'], ['community-profile', 'account'], ['appearance', 'appearance'], ['privacy', 'privacy'], ['administration', 'admin'], ['registration', 'admin/registration'], ['invitations', 'admin/registration'], ['secret-badges', 'admin/badges']]) {
    const tab = section === 'invitations' ? '&tab=invitations' : ''
    await assert.rejects(() => Base({ searchParams: Promise.resolve({ section, page: '2', filter: ['a', 'b'] }) }), { message: 'redirect:/profile/settings/' + target + '?page=2&filter=a&filter=b' + tab })
  }
  for (const [file, target, tab = ''] of [
    ['app/profile/settings/registration/page.tsx', 'registration'],
    ['app/profile/invitations/admin/page.tsx', 'registration', '&tab=invitations'],
    ['app/profile/settings/admin/invitations/page.tsx', 'registration', '&tab=invitations'],
    ['app/profile/badges/admin/page.tsx', 'badges'],
  ]) {
    const Page = (await import(new URL(file, root).href)).default
    await assert.rejects(() => Page({ searchParams: Promise.resolve({ page: '2', filter: ['a', 'b'] }) }), { message: 'redirect:/profile/settings/admin/' + target + '?page=2&filter=a&filter=b' + tab })
  }
})

test('Settings workspace: normal and administrative path changes retain the shell, Account draft and one profile request', async (t) => {
  await mount(t, settingsPage, settingsRoutes(adminProfile), async (view) => {
    await follow(view, category('account'))
    await view.click('Edit bio')
    await type(view, view.container.querySelector('#settings-bio'), 'Retain through canonical paths')
    const shell = view.container.querySelector('.settings')
    await open(view, 'administration')
    for (const id of ['registration', 'secret-badges', 'bulk-import', 'artist-management', 'group-management', 'audit-log', 'account']) {
      if (id === 'account') await board(view)
      await follow(view, category(id))
      assert.equal(view.container.querySelector('.settings'), shell)
      assert.equal(view.container.querySelector('#settings-bio').value, 'Retain through canonical paths')
      assert.ok(!view.window.document.querySelector('[role="dialog"]'), 'a mounted draft needs no discard prompt')
    }
    assert.equal(view.requests.filter((path) => path === '/api/profile').length, 1)
  }, {}, 1440)
})

test('B-122: invitations are emailed by default, show their latest email and allowance, and pending or expired ones can get a new link', async (t) => {
  const PENDING = 'b1220000-0000-4000-8000-000000000001', EXPIRED = 'b1220000-0000-4000-8000-000000000002', USED = 'b1220000-0000-4000-8000-000000000003'
  const row = (id, email, status, extra = {}) => ({ id, email, status, created_at: '2026-12-04T00:00:00Z', expires_at: '2026-12-11T00:00:00Z', note: null, last_email: null, ...extra })
  const invitations = [
    row(PENDING, 'pending@example.invalid', 'pending', { last_email: { attempt: 1, status: 'submitted', failure: null, requested_at: '2026-12-04T00:00:00Z', current_link: true } }),
    row(EXPIRED, 'expired@example.invalid', 'expired'),
    row(USED, 'used@example.invalid', 'used'),
  ]
  const allowance = { limit: 40, remaining: 39, nextSlotAt: null, configured: true, testRecipientsOnly: false }
  const sent = []
  const routes = {
    ...settingsRoutes(adminProfile),
    '/api/invitations/admin': (init) => {
      if (init?.method !== 'POST') return json({ invitations, emailAllowance: allowance })
      sent.push(JSON.parse(init.body))
      return json({ invitation: { ...invitations[0], email: 'new@example.invalid' }, signupUrl: '/auth/signup?token=fixture', email: { state: 'accepted' }, emailAllowance: { ...allowance, remaining: 38 } }, 201)
    },
    [`/api/invitations/admin/${EXPIRED}/link`]: (init) => {
      sent.push({ link: EXPIRED, ...JSON.parse(init.body) })
      return json({ invitation: invitations[1], signupUrl: '/auth/signup?token=renewed', email: { state: 'not_requested' }, emailAllowance: allowance })
    },
  }
  await mount(t, adminPage(registrationTabsPath, '?tab=invitations'), routes, async (view) => {
    const doc = view.window.document
    const send = async (element, event) => { await act(async () => { element.dispatchEvent(event) }); await view.settle() }
    const press = (element) => send(element, new view.window.MouseEvent('click', { bubbles: true, cancelable: true }))
    const dialog = () => doc.querySelector('[role="dialog"]')
    const button = (label, within = doc) => [...within.querySelectorAll('button')].find((node) => node.textContent.trim() === label)

    assert.match(view.text(), /39 of 40 invitation emails left in the last 24 hours\./)
    assert.match(view.text(), /Email accepted for delivery/)
    assert.doesNotMatch(view.text(), /delivered/i)
    // Every row has the actions menu on a phone; a used row's menu only repeats the button beside it, so wider lists leave it out.
    const actions = (id) => doc.querySelector(`[data-invitation-actions="${id}"]`)
    for (const id of [PENDING, EXPIRED]) assert.equal(actions(id).classList.contains('admin-menu-only'), false, id)
    assert.equal(actions(USED).classList.contains('admin-menu-only'), true)
    actions(USED).focus()
    await send(actions(USED), new view.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    assert.deepEqual([...doc.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent.trim()), ['Historical records'], 'a used invitation cannot be renewed or revoked')
    await send(doc.querySelector('[role="menu"]'), new view.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    assert.equal(doc.querySelectorAll('[role="menuitem"]').length, 0)

    await view.click('Invite member')
    assert.match(dialog().textContent, /Only administrators see this\. It is never included in the email\./)
    const checkbox = dialog().querySelector('input[name="sendEmail"]')
    assert.equal(checkbox.checked, true, 'Email the invitation is on by default')
    assert.equal(dialog().querySelector('select[name="expiresInDays"]').value, '7')
    assert.deepEqual([...dialog().querySelectorAll('select[name="expiresInDays"] option')].map((o) => o.textContent), ['1 day', '3 days', '7 days', '14 days', '30 days'])
    await type(view, dialog().querySelector('input[name="email"]'), 'new@example.invalid')
    await press(button('Create invitation', dialog()))
    assert.deepEqual(sent[0], { email: 'new@example.invalid', expiresInDays: 7, sendEmail: true })
    assert.match(dialog().textContent, /Email accepted for delivery/)
    assert.match(dialog().textContent, /Delivery isn't confirmed/)
    assert.match(dialog().querySelector('input[readonly]').value, /\/auth\/signup\?token=fixture$/, 'the link is still there to copy')
    await press(button('Done', dialog()))

    // An expired invitation gets a new link to copy, without email.
    const trigger = doc.querySelector(`[data-invitation-actions="${EXPIRED}"]`)
    trigger.focus()
    await send(trigger, new view.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    const items = [...doc.querySelectorAll('[role="menuitem"]')]
    assert.deepEqual(items.map((item) => item.textContent.trim()), ['Historical records', 'Email a new link…', 'Get a new link to copy…', 'Revoke invitation…'])
    await press(items[2])
    assert.match(dialog().textContent, /Get a new link\?/)
    assert.match(dialog().textContent, /The current link stops working right away/)
    await press(button('Create new link', dialog()))
    assert.deepEqual(sent[1], { link: EXPIRED, expiresInDays: 7, sendEmail: false })
    assert.match(dialog().textContent, /New link ready/)
    assert.match(dialog().textContent, /No email sent/)
    assert.match(dialog().querySelector('input[readonly]').value, /\/auth\/signup\?token=renewed$/)
  })
})

// FT-0053: Settings → Calendar. The link is a credential: shown once, never kept, replaced and revoked with a confirmation.
const calendarUrl = (n) => `https://gateway.example.test/feed/${String(n).repeat(43)}.ics`

test('Settings: Calendar turns the subscription on, shows the link once with the three apps, and says no calendar app has checked yet', async (t) => {
  const calls = []
  let active = false
  const routes = {
    ...settingsRoutes(memberProfile),
    '/api/calendar/subscription': (init) => {
      const method = init?.method ?? 'GET'
      calls.push(method)
      if (method === 'POST') { active = true; return json({ available: true, active: true, created_at: '2026-12-17T10:00:00Z', last_fetched_at: null, url: calendarUrl(calls.filter((m) => m === 'POST').length) }) }
      if (method === 'DELETE') { active = false; return json({ available: true, active: false, created_at: null, last_fetched_at: null }) }
      return json({ available: true, active, created_at: null, last_fetched_at: null })
    },
  }
  await mount(t, async () => { window.history.replaceState(null, '', '/profile/settings/calendar'); return settingsPage() }, routes, async (view) => {
    // The dialog is drawn outside the page container.
    const inDialog = async (label) => {
      const button = [...view.window.document.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent.trim() === label)
      assert.ok(button, `no "${label}" in the dialog`)
      await act(async () => { button.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })) })
      await view.settle()
    }
    assert.deepEqual(visibleHeadings(view), ['Calendar'])
    assert.match(view.text(), /Subscribe once and your calendar app keeps your Going shows up to date by itself/)
    assert.ok(!view.has('#calendar-subscription-link'), 'no link before it is turned on')
    await view.click('Turn on calendar subscription')
    const field = () => view.container.querySelector('#calendar-subscription-link')
    assert.equal(field().value, calendarUrl(1))
    assert.equal(field().readOnly, true)
    assert.equal(view.window.document.activeElement, field(), 'focus moves to the link so it can be copied at once')
    assert.match(view.text(), /This link is shown only now\. Anyone who has it can see the shows you are going to/)
    assert.match(view.text(), /No calendar app has checked your link yet\./)
    const links = Object.fromEntries([...view.container.querySelectorAll('.calendar-actions a')].map((a) => [a.textContent, a]))
    assert.equal(links['Open in Apple Calendar'].getAttribute('href'), calendarUrl(1).replace('https:', 'webcal:'))
    assert.equal(new URL(links['Add to Google Calendar'].href).searchParams.get('cid'), calendarUrl(1).replace('https:', 'webcal:'))
    assert.equal(new URL(links['Add to Outlook'].href).searchParams.get('url'), calendarUrl(1))
    for (const name of ['Add to Google Calendar', 'Add to Outlook']) {
      assert.match(links[name].rel, /noopener/); assert.match(links[name].rel, /noreferrer/); assert.equal(links[name].target, '_blank')
    }
    // The honest expectations are present: the calendar app, not Show Tracker, decides when it refreshes.
    assert.match(view.text(), /Your calendar app refreshes on its own schedule, so changes are not instant there/)
    assert.match(view.text(), /Google decides when to refresh and the interval cannot be changed/)
    assert.doesNotMatch(view.text(), /instantly|immediately sync|real.time/i)

    // Replacing asks first, then shows the new link; the browser holds the link only in the page.
    await view.click('Replace link')
    assert.match(view.window.document.body.textContent, /Replace your calendar link\?.*stop updating until you subscribe with the new one/)
    assert.deepEqual(calls, ['GET', 'POST'], 'nothing is replaced before the confirmation')
    await inDialog('Cancel')
    assert.deepEqual(calls, ['GET', 'POST'])
    await view.click('Replace link')
    await inDialog('Replace link')
    assert.deepEqual(calls, ['GET', 'POST', 'POST'])
    assert.equal(field().value, calendarUrl(2))
    assert.deepEqual(Object.keys(view.window.localStorage), [], 'the link is never written to browser storage')
    assert.deepEqual(Object.keys(view.window.sessionStorage), [])

    await view.click('Turn off')
    await inDialog('Turn off')
    assert.deepEqual(calls, ['GET', 'POST', 'POST', 'DELETE'])
    assert.ok(!field(), 'the link is gone from the page once it is off')
    assert.ok([...view.container.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Turn on calendar subscription'))
  })
})

test('Settings: Calendar on a later visit cannot show the link again, and shows when a calendar app last checked', async (t) => {
  const routes = { ...settingsRoutes(memberProfile), '/api/calendar/subscription': json({ available: true, active: true, created_at: '2026-12-01T10:00:00Z', last_fetched_at: '2026-12-16T15:30:00Z' }) }
  await mount(t, async () => { window.history.replaceState(null, '', '/profile/settings/calendar'); return settingsPage() }, routes, async (view) => {
    assert.ok(!view.has('#calendar-subscription-link'))
    assert.match(view.text(), /Subscription on\. Your calendar app adds the shows you mark Going/)
    assert.match(view.text(), /A calendar app last checked your link on /)
    assert.match(view.text(), /the link can’t be shown again/)
    assert.ok(view.has('.calendar-checked[data-checked="yes"]'))
  })
})

test('Settings: Calendar says so when no gateway is configured, when it cannot load, when a change fails, and in the demo', async (t) => {
  await mount(t, async () => { window.history.replaceState(null, '', '/profile/settings/calendar'); return settingsPage() }, { ...settingsRoutes(memberProfile), '/api/calendar/subscription': json({ available: false, active: false, created_at: null, last_fetched_at: null }) }, async (view) => {
    assert.match(view.text(), /not switched on right now\. You can still add a single show/)
    assert.ok(![...view.container.querySelectorAll('button')].some((b) => /Turn on|Turn off|Replace/.test(b.textContent)), 'nothing to turn on, nothing to remove')
  })
  await mount(t, async () => { window.history.replaceState(null, '', '/profile/settings/calendar'); return settingsPage() }, { ...settingsRoutes(memberProfile), '/api/calendar/subscription': json({ available: false, active: true, created_at: '2026-12-01T10:00:00Z', last_fetched_at: null }) }, async (view) => {
    assert.match(view.text(), /so your earlier link is not working/)
    assert.ok([...view.container.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Turn off'), 'a member can still remove an earlier link')
    assert.ok(![...view.container.querySelectorAll('button')].some((b) => /Turn on|Replace/.test(b.textContent)))
  })
  await mount(t, async () => { window.history.replaceState(null, '', '/profile/settings/calendar'); return settingsPage() }, { ...settingsRoutes(memberProfile), '/api/calendar/subscription': failure() }, async (view) => {
    assert.match(view.text(), /could not be loaded/)
  })
  await mount(t, async () => { window.history.replaceState(null, '', '/profile/settings/calendar'); return settingsPage() }, { ...settingsRoutes(memberProfile), '/api/calendar/subscription': json({ error: 'Calendar subscriptions are not connected in the demo, because a calendar application cannot reach a visitor\'s private copy.', demo: true }, 403) }, async (view) => {
    assert.match(view.text(), /not connected in the demo/)
  })
  let failNext = false
  const routes = { ...settingsRoutes(memberProfile), '/api/calendar/subscription': (init) => (init?.method === 'POST' && failNext) ? json({ error: 'Your calendar subscription could not be updated. Try again.' }, 503) : json({ available: true, active: false, created_at: null, last_fetched_at: null }) }
  await mount(t, async () => { window.history.replaceState(null, '', '/profile/settings/calendar'); return settingsPage() }, routes, async (view) => {
    failNext = true
    await view.click('Turn on calendar subscription')
    assert.match(alertText(view), /could not be updated/)
    assert.ok(!view.has('#calendar-subscription-link'))
  })
})

// A phone's page brings what the Board says of each section, so nothing is asked for and nothing on it changes after it is drawn.
test('Settings: the Board on a phone opens with what is saved now, never an amount, and asks again only after a section was open', async (t) => {
  const { PageAnswersProvider } = await import(new URL('lib/page-answers.tsx', root).href)
  const facts = {
    '/api/notifications/preferences': (on) => ({ categories: [{ inApp: on }, { push: true }], settings: { quietEnabled: on, quietStart: '22:00', quietEnd: '08:00' } }),
    '/api/calendar/subscription': (on) => ({ available: true, active: on }),
    '/api/profile/expense-visibility': (on) => ({ show_expenses_by_default: on }),
    '/api/profile/attendance-name-sharing': (on) => ({ share_attendance_names: on }),
    '/api/corrections': () => ({ corrections: [] }),
  }
  const now = Object.fromEntries(Object.entries(facts).map(([url, answer]) => [url, json(answer(true))]))
  const answers = { '/api/profile': JSON.stringify(memberProfile), ...Object.fromEntries(Object.entries(facts).map(([url, answer]) => [url, JSON.stringify(answer(false))])) }
  const Phone = async () => {
    const { default: Settings } = await settingsPage()
    const at = Date.now()
    return { default: () => createElement(PageAnswersProvider, { member: memberProfile.id, at, phone: true, answers }, createElement(Settings)) }
  }
  await mount(t, Phone, { ...settingsRoutes(memberProfile), ...now }, async (view) => {
    const tile = (id) => view.container.querySelector(category(id)).closest('.settings-tile')
    const said = () => ['notifications', 'calendar', 'privacy'].map((id) => tile(id).querySelector('.settings-tile-now').textContent)
    const read = () => view.requests.filter((url) => url in facts)
    assert.equal(view.container.querySelector('[role="switch"][aria-label="Calendar subscription"]').getAttribute('aria-checked'), 'false', 'the switch is there at once')
    assert.deepEqual(said(), ['0 in the app, 1 pushed. No quiet hours', 'Subscription is off', 'Spending starts hidden, your name stays off artwork'])
    assert.deepEqual(read(), [], 'the page brought the answers')
    await follow(view, category('appearance'))
    await board(view)
    assert.deepEqual(read().sort(), Object.keys(facts).sort(), 'a choice may have changed meanwhile')
    assert.deepEqual(said(), ['1 in the app, 1 pushed. Quiet 10 PM to 8 AM', 'Going shows are in your calendar', 'Spending always shown to you, your name can be on artwork'])
    assert.doesNotMatch(tile('privacy').textContent, /\d/, 'no amount, not even an example')
  })
})

test('Settings: the calendar switch on the Board opens the Calendar page on the new link, and asks before it turns the subscription off', async (t) => {
  const calls = []
  let refuse = true
  const answer = (active, more) => json({ available: true, active, created_at: null, last_fetched_at: null, ...more })
  const routes = { ...settingsRoutes(memberProfile), '/api/calendar/subscription': (init) => {
    const method = init?.method ?? 'GET'
    calls.push(method)
    if (method === 'POST') return refuse ? json({ error: 'Your calendar subscription could not be updated. Try again.' }, 503) : answer(true, { url: calendarUrl(1) })
    return answer(false)
  } }
  await mount(t, settingsPage, routes, async (view) => {
    const toggle = () => view.container.querySelector('[role="switch"][aria-label="Calendar subscription"]')
    const press = async (control) => { await act(async () => control.click()); await view.settle() }
    await press(toggle())
    assert.match(toggle().closest('.settings-tile').textContent, /could not be updated/)
    assert.equal(view.window.location.pathname, '/profile/settings', 'a refused change stays on the Board')

    refuse = false
    await press(toggle())
    assert.equal(view.window.location.pathname, '/profile/settings/calendar')
    assert.equal(view.container.querySelector('#calendar-subscription-link').value, calendarUrl(1), 'the link is shown once, here')
    assert.equal(calls.filter((method) => method === 'POST').length, 2, 'opening the page issues no other link')

    await board(view)
    await press(toggle())
    assert.ok(!calls.includes('DELETE'), 'nothing is turned off before the question is answered')
    const button = [...view.window.document.querySelectorAll('[role="alertdialog"] button, [role="dialog"] button')].find((entry) => entry.textContent.trim() === 'Turn off')
    await press(button)
    assert.equal(calls.filter((method) => method === 'DELETE').length, 1)
    assert.equal(toggle().getAttribute('aria-checked'), 'false')
    assert.equal(view.window.location.pathname, '/profile/settings')
  })
})

test('Settings: the hours drawn as quiet are the ones push is held back, also past midnight', async () => {
  const { quietHours, quietText } = await import(new URL('lib/settings-quiet-hours.ts', root).href)
  const held = (quiet) => quietHours(quiet).flatMap((on, hour) => on ? [hour] : [])
  assert.deepEqual(held(null), [])
  assert.deepEqual(held({ start: '22:00', end: '08:00' }), [0, 1, 2, 3, 4, 5, 6, 7, 22, 23])
  assert.deepEqual(held({ start: '13:00', end: '15:00' }), [13, 14])
  assert.equal(quietText({ start: '22:00', end: '08:30' }), '10 PM to 8:30 AM')
})

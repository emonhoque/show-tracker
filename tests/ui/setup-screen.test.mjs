// FT-0380: the one required setup screen, and the username screen for accounts from before usernames.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { mount, root } from '../helpers/ui/route-harness.mjs'

const { ProfileForm } = await import(new URL('app/auth/setup-profile/ProfileForm.tsx', root).href)
const { UsernameForm } = await import(new URL('app/auth/username/UsernameForm.tsx', root).href)
const { suggestUsername } = await import(new URL('lib/username.ts', root).href)

const form = (props) => async () => ({ default: () => createElement(ProfileForm, {
  displayName: '', avatarUrl: null, googleAvatarUrl: null, sharesName: true, next: '/', ...props,
}) })
const available = { '/api/profile/username': () => Response.json({ status: 'available', message: 'Available.' }) }
const field = (view, name) => view.container.querySelector(`input[name="${name}"]`)
const type = async (view, name, value) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(view.window.HTMLInputElement.prototype, 'value').set.call(field(view, name), value)
    field(view, name).dispatchEvent(new view.window.Event('input', { bubbles: true }))
  })
}
const press = async (view, label) => {
  const button = [...view.container.querySelectorAll('button')].find((item) => item.textContent.trim() === label)
  assert.ok(button, label)
  await act(async () => button.click())
}

test('a username is suggested from the name, and is always one the rules accept', () => {
  for (const [name, expected] of [
    ['Mira Okafor', 'mira_okafor'], ['  José  Núñez ', 'jose_nunez'], ['DJ!!Test??', 'dj_test'], ['_x_y_', 'x_y'],
    ['Al', ''], ['李雷', ''], ['', ''], ['A name that is much longer than allowed', 'a_name_that_is_much_long'],
    ['abcdefghijklmnopqrstuvw xyz', 'abcdefghijklmnopqrstuvw'],
  ]) assert.equal(suggestUsername(name), expected, name)
})

test('setup is one screen: an empty name, a username that follows it until the member types one, and no look', async (t) => {
  await mount(t, form(), available, async (view) => {
    assert.equal(field(view, 'display_name').value, '')
    assert.equal(field(view, 'username').value, '')
    assert.doesNotMatch(view.text(), /New member|Step 1|Color theme|Appearance/)
    await type(view, 'display_name', 'Mira Okafor')
    assert.equal(field(view, 'username').value, 'mira_okafor')
    await type(view, 'username', 'mira')
    await type(view, 'display_name', 'Mira O')
    assert.equal(field(view, 'username').value, 'mira', 'their own username is never replaced')
    await type(view, 'username', '')
    await type(view, 'display_name', 'Mira')
    assert.equal(field(view, 'username').value, '', 'nor filled in again after they cleared it')
  })
})

test('a name that came with the account suggests the username at once; a chosen username is not asked again', async (t) => {
  await mount(t, form({ displayName: 'Mira Okafor' }), available, async (view) => {
    assert.equal(field(view, 'display_name').value, 'Mira Okafor')
    assert.equal(field(view, 'username').value, 'mira_okafor')
  })
  await mount(t, form({ displayName: 'Mira', username: 'mira' }), {}, async (view) => {
    assert.equal(field(view, 'username'), null)
    assert.deepEqual(view.requests, [])
  })
})

test('pronouns are folded away, and a value that needs fixing cannot be hidden', async (t) => {
  await mount(t, form(), available, async (view) => {
    const more = view.container.querySelector('details')
    assert.equal(more.open, false)
    assert.match(more.querySelector('summary').textContent, /Pronouns \(optional\)/)
    await type(view, 'pronouns', 'he/him')
    assert.equal(more.open, false, 'a good value leaves it as the member had it')
    await type(view, 'pronouns', 'bad\u0007value')
    assert.equal(more.open, true)
  })
})

test('the name-sharing choice shows the default, says what it does, and is sent only when changed', async (t) => {
  await mount(t, form(), available, async (view) => {
    assert.match(view.text(), /Your first name can appear[\s\S]*This is on unless you turn it off/)
    assert.equal(field(view, 'share_name'), null)
    await press(view, 'Keep my name out')
    assert.equal(field(view, 'share_name').value, 'no')
    assert.match(view.text(), /Your name stays off/)
    await press(view, 'Include my name')
    assert.equal(field(view, 'share_name'), null, 'back at the account’s own choice there is nothing to write')
  })
  await mount(t, form({ sharesName: false }), available, async (view) => {
    assert.match(view.text(), /Your name stays off/, 'an earlier choice is shown, never reset')
    await press(view, 'Include my name')
    assert.equal(field(view, 'share_name').value, 'yes')
  })
})

test('the photo is one named button beside the name', async (t) => {
  await mount(t, form(), available, async (view) => {
    assert.ok(view.container.querySelector('button[aria-label="Add a profile photo (optional)"]'))
    assert.equal(view.container.querySelector('button[aria-label="Remove profile photo"]'), null)
  })
  await mount(t, form({ avatarUrl: 'https://lh3.googleusercontent.com/fixture' }), available, async (view) => {
    assert.ok(view.container.querySelector('button[aria-label="Change profile photo"]'))
    assert.ok(view.container.querySelector('button[aria-label="Remove profile photo"]'))
  })
})

test('the username screen suggests one from the name the group already knows', async (t) => {
  await mount(t, async () => ({ default: () => createElement(UsernameForm, { displayName: 'Mira Okafor', next: '/' }) }), available, async (view) => {
    assert.equal(field(view, 'username').value, 'mira_okafor')
    assert.match(view.text(), /Save and continue/)
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 400)) })
    assert.match(view.text(), /Available\. Your profile will be \/member\/mira_okafor/)
  })
})

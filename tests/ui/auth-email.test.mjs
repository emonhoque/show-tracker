// FT-0380: the step after an email was sent, on the page that asked for it, and the way to another email.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement, useState } from 'react'
import { mount, root } from '../helpers/ui/route-harness.mjs'

const { AuthForm } = await import(new URL('app/auth/AuthForm.tsx', root).href)
const { countdown } = await import(new URL('lib/auth/email-request.ts', root).href)

// Node's own navigator says nothing about the connection; these pages refuse to submit without one.
Object.defineProperty(globalThis.navigator, 'onLine', { value: true, configurable: true })

const form = (props) => async () => ({ default: () => createElement(AuthForm, { registrationMode: 'open', ...props }) })
const actions = (t, answers) => { globalThis.routeAuthActions = answers; t.after(() => { delete globalThis.routeAuthActions }) }
/** Types into a controlled field as React sees it. */
const type = async (view, name, value) => {
  const input = view.container.querySelector(`input[name="${name}"]`)
  await act(async () => {
    Object.getOwnPropertyDescriptor(view.window.HTMLInputElement.prototype, 'value').set.call(input, value)
    input.dispatchEvent(new view.window.Event('input', { bubbles: true }))
  })
}
const submit = async (view, within = 'form') => {
  // React reads the form with the page's own FormData; Node's cannot read a form.
  const nodeFormData = globalThis.FormData
  globalThis.FormData = view.window.FormData
  await act(async () => { view.container.querySelector(within).dispatchEvent(new view.window.Event('submit', { bubbles: true, cancelable: true })) })
  await view.settle()
  globalThis.FormData = nodeFormData
}

test('the countdown reads as minutes and seconds', () => {
  assert.deepEqual([60, 58.2, 9, 0, -3].map(countdown), ['1:00', '0:59', '0:09', '0:00', '0:00'])
})

const CODE_FIELD = 'input[name="code"]'
const codeForm = `form:has(${CODE_FIELD})`, resendForm = 'form:has(input[name="purpose"])'
const alert = (view) => view.container.querySelector('[role="alert"]')?.textContent ?? ''

test('after creating an account the page asks for the code, and what was typed stays in the page alone', async (t) => {
  const asked = [], confirmed = []
  actions(t, {
    signup: async () => ({ sent: 'mira@example.test' }), confirmSignupCode: async (data) => { confirmed.push(Object.fromEntries(data)); return 'refused' },
    resendEmail: async (data) => { asked.push(Object.fromEntries(data)); return { ok: true, message: 'New code sent.' } },
  })
  await mount(t, form({ mode: 'signup' }), {}, async (view) => {
    await type(view, 'email', 'mira@example.test')
    await type(view, 'password', 'concert-nights-2027')
    await submit(view)
    assert.match(view.text(), /Check your inbox.*Enter the 6-digit code we sent to mira@example\.test/)
    const field = view.container.querySelector(CODE_FIELD)
    assert.deepEqual([field.getAttribute('autocomplete'), field.getAttribute('inputmode'), field.getAttribute('aria-label')], ['one-time-code', 'numeric', '6-digit code'])
    assert.equal(view.window.document.activeElement, field, 'ready to type, with the heading\'s words as its description')
    assert.match(view.window.document.getElementById(field.getAttribute('aria-describedby')).textContent, /mira@example\.test/)
    assert.doesNotMatch(view.container.innerHTML, /concert-nights/, 'the password is not written into the page')
    assert.equal(view.window.location.href, 'http://localhost/')
    assert.equal(view.window.localStorage.length + view.window.sessionStorage.length, 0, 'nothing typed is stored')

    await type(view, 'code', 'code: 482 913.')
    assert.equal(field.value, '482913', 'a pasted code keeps its digits only')
    await submit(view, codeForm)
    assert.deepEqual(confirmed, [{ email: 'mira@example.test', code: '482913', password: 'concert-nights-2027' }])
    assert.match(alert(view), /That code isn’t right/)
    assert.equal(view.container.querySelector(CODE_FIELD).getAttribute('aria-invalid'), 'true')

    // A press inside Auth's limit is not sent; it says when another can be.
    await submit(view, resendForm)
    assert.equal(asked.length, 0)
    assert.match(view.text(), /on its way\. You can send another in/)
    assert.equal(view.has(resendForm), false)
  })
})

test('an hour later the same refusal says the code expired; a new one starts the hour again', async (t) => {
  let now = 1_000_000
  t.mock.method(Date, 'now', () => now)
  actions(t, { signup: async () => ({ sent: 'mira@example.test' }), confirmSignupCode: async () => 'refused', resendEmail: async () => ({ ok: true, message: 'New code sent.' }) })
  await mount(t, form({ mode: 'signup' }), {}, async (view) => {
    await submit(view)
    now += 61 * 60_000
    await type(view, 'code', '482913')
    await submit(view, codeForm)
    assert.match(alert(view), /That code has expired\. Send a new one below\./)
    await submit(view, resendForm)
    assert.match(view.text(), /New code sent\. You can send another in/)
    assert.match(view.text(), /1:00/)
    assert.equal(view.container.querySelector(CODE_FIELD).value, '', 'the old code is cleared')
    await type(view, 'code', '111111')
    await submit(view, codeForm)
    assert.match(alert(view), /That code isn’t right/)
  })
})

test('a reset takes the code and the new password on one page, and does not say whether the address has an account', async (t) => {
  const saved = [], asked = []
  let now = 1_000_000
  t.mock.method(Date, 'now', () => now)
  actions(t, {
    forgotPassword: async () => ({ sent: 'mira@example.test' }), resetWithCode: async (data) => { saved.push(Object.fromEntries(data)); return 'Too many tries. Wait a minute, then send a new code.' },
    resendEmail: async (data) => { asked.push(Object.fromEntries(data)); return { ok: true, message: 'New code sent.' } },
  })
  await mount(t, form({ mode: 'forgot' }), {}, async (view) => {
    await submit(view)
    assert.match(view.text(), /Choose a new password.*If mira@example\.test is registered, we sent it a 6-digit code/)
    await type(view, 'code', '482913')
    await type(view, 'password', 'a-new-long-password')
    await type(view, 'confirmation', 'a-new-long-password')
    await submit(view, codeForm)
    assert.deepEqual(saved, [{ email: 'mira@example.test', code: '482913', password: 'a-new-long-password', confirmation: 'a-new-long-password' }])
    assert.match(alert(view), /Too many tries/)
    assert.equal(view.container.querySelector('input[name="password"]').value, 'a-new-long-password', 'a refused code does not cost the typed password')
    now += 61_000
    await submit(view, resendForm)
    assert.deepEqual(asked, [{ email: 'mira@example.test', purpose: 'recovery' }])
  })
})

test('an email that could not be sent says so and can be tried again at once', async (t) => {
  let now = 1_000_000
  t.mock.method(Date, 'now', () => now)
  actions(t, { signup: async () => ({ sent: 'mira@example.test' }), resendEmail: async () => ({ ok: false, message: 'Could not send the email. Try again later.' }) })
  await mount(t, form({ mode: 'signup' }), {}, async (view) => {
    await submit(view)
    now += 61_000
    await submit(view, resendForm)
    assert.match(alert(view), /Could not send the email/)
    assert.equal(view.has(resendForm), true)
  })
})

test('"Use a different address" returns to the form, and the next answer is shown again', async (t) => {
  let n = 0
  actions(t, { signup: async () => ({ sent: `mira${++n}@example.test` }) })
  await mount(t, form({ mode: 'signup' }), {}, async (view) => {
    await submit(view)
    await view.click('Use a different address')
    assert.equal(view.has('input[name="password"]'), true)
    await submit(view)
    assert.match(view.text(), /mira2@example\.test/)
  })
})

test('sign-in for an unconfirmed address sends a code and goes on to it with the password just typed', async (t) => {
  const asked = [], confirmed = []
  actions(t, {
    login: async () => ({ unconfirmed: 'mira@example.test' }), resendEmail: async (data) => { asked.push(Object.fromEntries(data)); return { ok: true, message: 'New code sent.' } },
    confirmSignupCode: async (data) => { confirmed.push(Object.fromEntries(data)); return '' },
  })
  await mount(t, form({ mode: 'login' }), {}, async (view) => {
    await type(view, 'password', 'concert-nights-2027')
    await submit(view)
    assert.match(alert(view), /isn’t confirmed yet/)
    assert.equal(view.has('input[name="password"]'), true, 'the sign-in form stays')
    await submit(view, resendForm)
    assert.deepEqual(asked, [{ email: 'mira@example.test', purpose: 'signup' }])
    await type(view, 'code', '482913')
    await submit(view, codeForm)
    assert.deepEqual(confirmed, [{ email: 'mira@example.test', code: '482913', password: 'concert-nights-2027' }])
  })
})

const invitation = { group: 'EDM Adoption Clinic', inviter: 'Jordan Reyes', email: 'mira@example.test', openUntil: 'Saturday, January 9' }

test('an invitation says who sent it, fixes the address, and offers Google and Discord first', async (t) => {
  const sent = [], started = []
  actions(t, { signup: async (data) => { sent.push(Object.fromEntries(data)); return { sent: 'mira@example.test' } }, startOAuth: async (data) => { started.push(Object.fromEntries(data)); return '' } })
  await mount(t, form({ mode: 'signup', registrationMode: 'invite_only', token: 'a'.repeat(64), invitation }), {}, async (view) => {
    assert.match(view.text(), /Jordan Reyes invited you/)
    assert.match(view.text(), /Join the group.*open until Saturday, January 9/)
    assert.equal([...view.container.querySelectorAll('h1')].length, 1)
    const email = view.container.querySelector('input[name="email"]')
    assert.deepEqual([email.value, email.readOnly, email.tabIndex, email.getAttribute('aria-hidden')], ['mira@example.test', true, -1, 'true'])
    const order = [...view.container.querySelectorAll('button')].map((button) => button.textContent.trim()).filter(Boolean)
    assert.ok(order.findIndex((label) => /Google/.test(label)) < order.indexOf('Create account'))
    await type(view, 'password', 'concert-nights-2027')
    await submit(view, 'form:has(input[name="password"])')
    assert.deepEqual(sent, [{ token: 'a'.repeat(64), email: 'mira@example.test', password: 'concert-nights-2027' }])
    assert.match(view.text(), /Enter the 6-digit code/)
    assert.doesNotMatch(view.text(), /Use a different address/, 'an invitation is for one address')
  })
})

// Signing up uses the invitation, and the server draws the page again with the answer.
test('the code step keeps its place, and the password, when the page behind it finds the invitation used', async (t) => {
  const { InvitationState } = await import(new URL('app/auth/signup/InvitationState.tsx', root).href)
  const confirmed = []
  let redraw
  function Page() {
    const [state, setState] = useState('valid')
    redraw = setState
    return createElement(AuthForm, { mode: 'signup', registrationMode: 'invite_only', token: 'a'.repeat(64),
      ...(state === 'valid' ? { invitation } : { instead: createElement(InvitationState, { group: invitation.group, invitation: { ...invitation, state } }) }) })
  }
  actions(t, { signup: async () => { redraw('pending'); return { sent: 'mira@example.test' } }, confirmSignupCode: async (data) => { confirmed.push(Object.fromEntries(data)); return '' } })
  await mount(t, async () => ({ default: Page }), {}, async (view) => {
    await type(view, 'password', 'concert-nights-2027')
    await submit(view, 'form:has(input[name="password"])')
    assert.match(view.text(), /Enter the 6-digit code we sent to mira@example\.test/)
    assert.doesNotMatch(view.text(), /Finish joining|Use a different address/)
    await type(view, 'code', '482913')
    await submit(view, codeForm)
    assert.equal(confirmed[0].password, 'concert-nights-2027')
  })
})

test('an invitation from someone whose account is gone still reads as one', async (t) => {
  await mount(t, form({ mode: 'signup', registrationMode: 'invite_only', token: 'a'.repeat(64), invitation: { ...invitation, inviter: null } }), {}, async (view) => {
    assert.match(view.text(), /You’re invited/)
    assert.doesNotMatch(view.text(), /null/)
  })
})

test('a link that cannot create an account says what happened and what to do', async (t) => {
  const { InvitationState } = await import(new URL('app/auth/signup/InvitationState.tsx', root).href)
  const show = (state) => async () => ({ default: () => createElement(InvitationState, { group: invitation.group, invitation: { ...invitation, state } }) })
  for (const [state, title, action] of [
    ['expired', /This invitation has expired.*open until Saturday, January 9\. Ask Jordan Reyes/, 'Back to sign in'], ['used', /You’ve already joined.*mira@example\.test/, 'Sign in'],
    ['revoked', /This invitation was withdrawn/, 'Back to sign in'], ['invalid', /This link isn’t complete/, 'Back to sign in'],
  ]) {
    await mount(t, show(state), {}, async (view) => {
      assert.match(view.text(), title)
      assert.equal(view.container.querySelectorAll('h1').length, 1)
      assert.equal(view.container.querySelector('a').textContent, action)
      const band = view.container.querySelector('.auth-welcome')
      assert.equal(/Jordan Reyes invited you/.test(band.textContent), state !== 'invalid', 'the brand area names the inviter, except for a link that matches no invitation')
    })
  }
  const asked = []
  actions(t, { resendEmail: async (data) => { asked.push(Object.fromEntries(data)); return { ok: true, message: 'New code sent.' } } })
  await mount(t, show('pending'), {}, async (view) => {
    assert.match(view.text(), /Finish joining/)
    await submit(view, resendForm)
    assert.deepEqual(asked, [{ email: 'mira@example.test', purpose: 'signup' }])
    assert.match(view.text(), /Enter the 6-digit code we sent to mira@example\.test/)
  })
})

test('signing up without a link has the brand area and names nobody; the other pages keep the small mark', async (t) => {
  await mount(t, form({ mode: 'signup', registrationMode: 'invite_only' }), {}, async (view) => {
    assert.match(view.container.querySelector('.auth-welcome').textContent, /Every show, kept together/)
    assert.doesNotMatch(view.text(), /invited you|Welcome to the app/)
  })
  await mount(t, form({ mode: 'forgot' }), {}, async (view) => assert.equal(view.has('.auth-welcome'), false))
})

test('an address this device just confirmed is filled in and says why', async (t) => {
  await mount(t, form({ mode: 'login', knownAddress: 'mira@example.test' }), {}, async (view) => {
    assert.equal(view.container.querySelector('input[name="email"]').value, 'mira@example.test')
    assert.match(view.text(), /Filled in from this device/)
    await type(view, 'email', 'someone@example.test')
    assert.doesNotMatch(view.text(), /Filled in from this device/)
  })
})

test('an email link that no longer works leads to a new one', async (t) => {
  await mount(t, form({ mode: 'login', linkExpired: true, notice: 'This email link is invalid or has expired.' }), {}, async (view) => {
    assert.equal(view.container.querySelector('[role="alert"] a')?.getAttribute('href'), '/auth/verify-email')
  })
})

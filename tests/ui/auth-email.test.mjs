// FT-0380: the step after an email was sent, on the page that asked for it, and the way to another email.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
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

test('after creating an account the page says which address was written to, and keeps the address out of the address bar', async (t) => {
  const asked = []
  actions(t, { signup: async () => ({ sent: 'mira@example.test' }), resendEmail: async (data) => { asked.push(Object.fromEntries(data)); return { ok: true, message: 'New link sent.' } } })
  await mount(t, form({ mode: 'signup' }), {}, async (view) => {
    await type(view, 'email', 'mira@example.test')
    await submit(view)
    assert.match(view.text(), /Check your inbox/)
    assert.match(view.text(), /confirmation link to mira@example\.test/)
    assert.equal(view.window.location.href, 'http://localhost/')
    assert.equal(view.window.document.activeElement?.tagName, 'H1', 'the new step is announced: focus is on its heading')
    assert.equal(view.window.localStorage.length + view.window.sessionStorage.length, 0, 'nothing typed is stored')

    // A press inside Auth's limit is not sent; it says when another can be.
    await submit(view)
    assert.equal(asked.length, 0)
    assert.match(view.text(), /on its way\. You can send another in/)
    assert.equal(view.has('form'), false)
  })
})

test('once the limit has passed another email is sent for the same address, and the wait starts again', async (t) => {
  const asked = []
  let now = 1_000_000
  t.mock.method(Date, 'now', () => now)
  actions(t, { forgotPassword: async () => ({ sent: 'mira@example.test' }), resendEmail: async (data) => { asked.push(Object.fromEntries(data)); return { ok: true, message: 'New link sent.' } } })
  await mount(t, form({ mode: 'forgot' }), {}, async (view) => {
    await submit(view)
    assert.match(view.text(), /If it’s registered, a reset link is on its way/, 'the page does not say whether the address has an account')
    now += 61_000
    await submit(view)
    assert.deepEqual(asked, [{ email: 'mira@example.test', purpose: 'recovery' }])
    assert.match(view.text(), /New link sent\. You can send another in/)
    assert.match(view.text(), /1:00/)
  })
})

test('an email that could not be sent says so and can be tried again at once', async (t) => {
  let now = 1_000_000
  t.mock.method(Date, 'now', () => now)
  actions(t, { signup: async () => ({ sent: 'mira@example.test' }), resendEmail: async () => ({ ok: false, message: 'Could not send the email. Try again later.' }) })
  await mount(t, form({ mode: 'signup' }), {}, async (view) => {
    await submit(view)
    now += 61_000
    await submit(view)
    assert.match(view.container.querySelector('[role="alert"]').textContent, /Could not send the email/)
    assert.equal(view.has('form'), true)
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

test('sign-in for an unconfirmed address offers a new confirmation without leaving the page', async (t) => {
  const asked = []
  actions(t, { login: async () => ({ unconfirmed: 'mira@example.test' }), resendEmail: async (data) => { asked.push(Object.fromEntries(data)); return { ok: true, message: 'New link sent.' } } })
  await mount(t, form({ mode: 'login' }), {}, async (view) => {
    await submit(view)
    assert.match(view.container.querySelector('[role="alert"]').textContent, /isn’t confirmed yet/)
    await submit(view, 'form:has(input[name="purpose"])')
    assert.deepEqual(asked, [{ email: 'mira@example.test', purpose: 'signup' }])
    assert.equal(view.has('input[name="password"]'), true, 'the sign-in form stays')
  })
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

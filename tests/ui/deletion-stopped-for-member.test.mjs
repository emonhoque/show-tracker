// The list of members offers "Stop deletion at their request" for a deletion the member planned while they cannot sign in, and for nobody else; its dialog
// asks how the request was checked. The real components in jsdom; the server's actions are stand-ins.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { act, createElement } from 'react'
import { mount, type } from '../helpers/ui/route-harness.mjs'
import { stubResolution } from '../helpers/app/tsx-loader.mjs'

const did = globalThis.memberActions = []
const answers = (names) => names.map((name) => `export const ${name} = async (input) => { globalThis.memberActions.push(['${name}', input]); return { ok: true, emailed: true } }`).join('\n')
const stubs = {
  './account-actions': answers(['liftSuspension', 'releaseMemberDeletion', 'scheduleMemberDeletion', 'sendPasswordReset', 'stopDeletionForMember', 'stopMemberDeletion', 'suspendMember']),
  './actions': answers(['loadMembersForSearch', 'previewMemberRemoval', 'removeMember']),
  './history-actions': answers(['associateHistory', 'loadMemberHistory', 'previewHistoryAssociation', 'releaseHistory']),
}
registerHooks({ resolve: (specifier, context, next) => (/\/registration\/\w+\.tsx$/.test(context.parentURL ?? '') && stubResolution(stubs, specifier)) || next(specifier, context) })

const AT = '2027-01-14T03:30:00+00:00', deletion = (more) => ({ due_at: AT, by_member: true, waits: false, held: null, ...more })
const CASES = {
  Locked: { deletion: deletion({ locked: true }) }, Suspended: { suspended_at: AT, deletion: deletion({ held: 'suspension' }) }, Leaving: { deletion: deletion() },
  Decided: { suspended_at: AT, deletion: deletion({ by_member: false }) }, Quiet: { suspended_at: AT }, Active: null,
}
const members = Object.entries(CASES).map(([name, condition], i) => ({ id: `40000000-0000-4000-8000-00000000000${i}`, display_name: name, username: name.toLowerCase(), avatar_url: null, joined_at: AT, last_seen_at: null, last_sign_in_at: null, created_at: AT, is_admin: false, is_self: false, methods: [], providers: [], condition }))

test('it is offered while the member cannot sign in and planned the deletion themselves, and asks how the request was checked', async (t) => {
  // Loaded once there is a document: the menu's library looks for one when it loads.
  const page = async () => {
    const { RegistrationMembers } = await import('../../app/profile/settings/registration/RegistrationMembers.tsx')
    return { default: () => createElement(RegistrationMembers, { list: { members, has_more: false }, page: 1, pageSize: 25, plannedDeletion: true }) }
  }
  await mount(t, page, {}, async (view) => {
    const { document } = view.window, key = async (target, name) => { await act(async () => { target.dispatchEvent(new view.window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })) }); await view.settle() }
    const open = async (name) => { const trigger = document.querySelector(`[aria-label="More actions for ${name}"]`); assert.ok(trigger, name); trigger.focus(); await key(trigger, 'Enter'); return [...document.querySelectorAll('[role="menuitem"]')] }
    const offered = {}
    for (const name of Object.keys(CASES)) { offered[name] = (await open(name)).map((item) => item.textContent).filter((text) => /Stop deletion/.test(text)).join(); await key(document.activeElement, 'Escape') }
    assert.deepEqual(offered, { Locked: 'Stop deletion at their request…', Suspended: 'Stop deletion at their request…', Leaving: '', Decided: 'Stop deletion…', Quiet: '', Active: '' })

    for (const [name, stays] of [['Locked', /stays locked/], ['Suspended', /stays suspended/]]) {
      did.length = 0
      const item = (await open(name)).find((one) => /at their request/.test(one.textContent))
      await act(async () => item.click()); await view.settle()
      const dialog = document.querySelector('[role="dialog"]'), submit = () => dialog.querySelector('button[type="submit"]')
      assert.match(dialog.textContent, new RegExp(`Stop ${name}’s deletion at their request\\?`)); assert.match(dialog.textContent, stays); assert.match(dialog.textContent, /How did you check that it was them\?/)
      assert.equal(submit().disabled, true, 'not without a word on how')
      await type(view, dialog.querySelector('textarea'), 'Called me')
      assert.equal(submit().disabled, false)
      await act(async () => submit().click()); await view.settle()
      assert.deepEqual(did, [['stopDeletionForMember', { userId: members.find((one) => one.display_name === name).id, reason: 'Called me' }]])
      assert.equal(document.querySelector('[role="dialog"]'), null)
    }
  }, {}, 1440)
})

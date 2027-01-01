// The application's own emails about an account (V2.3.7): codes, a deletion that was scheduled, stopped or carried out, a suspension, an answer to an
// appeal, and sign-in methods. Pure, like the invitation email. A code is never in a subject or preview line, which a locked phone shows.

import { deletionDay } from '@/lib/accounts/status'
import { inviterLabel, type RenderedEmail } from '@/lib/email/invitation'
import { button, code as codeBlock, escapeHtml, facts, notice, paragraph, renderEmail, smallPrint, textFooter } from '@/lib/email/layout'
import type { EmailBlock } from '@/lib/email/layout'

export type AccountEmail =
  | { kind: 'delete_code' | 'appeal_code'; code: string }
  | { kind: 'method_code'; code: string; action: 'connect' | 'remove'; method: string }
  | { kind: 'planned'; due: string; byMember: boolean }
  /** `suspended`: they cannot sign in, but can still see their account with a code. `locked`: locked by hand, so no page is open to them. */
  | { kind: 'reminder' | 'released'; due: string; byMember: boolean; suspended: boolean; locked: boolean }
  /** An administrator did it because the member asked. What kept them out stays: `suspended`, or else a lock. */
  | { kind: 'stopped_for_member'; suspended: boolean }
  | { kind: 'kept' | 'stopped' | 'deleted' }
  /** `held`: a deletion that was planned before waits for an administrator. */
  | { kind: 'suspended'; held: boolean }
  /** `deletion`: one that goes on now, and its day; `held` when that still waits for an administrator. `locked`: they still cannot sign in. */
  | { kind: 'lifted'; locked?: boolean; deletion: { due: string; byMember: boolean; held: boolean } | null }
  | { kind: 'answered'; state: 'resolved' | 'declined'; answer: string; about: 'suspension' | 'deletion'; due: string | null; held: boolean }
  | { kind: 'method_added' | 'method_removed'; method: string }

/** One part of a message in both of its forms. */
type Part = { html: EmailBlock; text: string[] }
const say = (text: string): Part => ({ html: paragraph(escapeHtml(text)), text: [text] })
const fine = (text: string): Part => ({ html: smallPrint(escapeHtml(text)), text: [text] })
const note = (lead: string, text: string): Part => ({ html: notice(escapeHtml(lead), escapeHtml(text)), text: [`${lead} ${text}`] })
const fact = (label: string, value: string): Part => ({ html: facts([[label, escapeHtml(value).replace(/\n/g, '<br>')]]), text: [`${label}: ${value}`] })
const link = (label: string, href: string): Part => ({ html: button(label, escapeHtml(href)), text: [`${label}:`, href] })
const digits = (value: string): Part => ({ html: codeBlock(value), text: [value] })

const CODE_FINE = 'It works once, for 10 minutes. Never share it.'
const NOT_YOU = 'Someone may have access to your account. Reset your password right away and message an administrator.'

const ON_HOLD = 'The deletion of your account is on hold until an administrator has reviewed it. You get an email with the new date before anything is deleted.'

/** What a member who cannot sign in can still do about a deletion. One they asked for, an administrator stops for them. */
const heldOptions = (email: { byMember: boolean; suspended: boolean }): string => email.suspended
  ? 'Changed your mind? You can still keep your account, or ask an administrator to stop the deletion for you. Your account stays suspended.'
  : `Your account is locked, so you can’t sign in right now. ${email.byMember ? 'Changed your mind? Ask an administrator to stop the deletion for you. Your account stays locked.' : 'If you think this is a mistake, message an administrator before then.'}`

type Message = { subject: string; preview: string; eyebrow: string; heading: string; parts: Part[]; reason: string }

function compose(email: AccountEmail, site: string): Message {
  const open = (path: string) => `${site}${path}`
  const account = 'You got this email because it is about the Show Tracker account with this address.'
  const security = 'You got this email because a sign-in method changed on the account that uses this address.'
  switch (email.kind) {
    case 'delete_code': return { subject: 'Confirm that you want to delete your account', preview: 'Enter the code in Show Tracker. Nothing happens without it.', eyebrow: 'Account', heading: 'Schedule the deletion of your account',
      parts: [say('Enter this code in Show Tracker to schedule the deletion. You then have 14 days to change your mind.'), digits(email.code), note('Not you?', `Don't share the code. ${NOT_YOU}`), fine(CODE_FINE)], reason: account }
    case 'appeal_code': return { subject: 'Your Show Tracker code', preview: 'Enter the code to appeal the decision about your account.', eyebrow: 'Account', heading: 'Confirm that this is your account',
      parts: [say('Enter this code in Show Tracker to see your account and appeal the decision.'), digits(email.code), fine(`${CODE_FINE} Didn't ask for this? Ignore this email.`)], reason: account }
    case 'method_code': return { subject: 'Your Show Tracker code', preview: `Enter the code to ${email.action} ${email.method}.`, eyebrow: 'Verification', heading: email.action === 'connect' ? `Connect ${email.method}` : `Remove ${email.method}`,
      parts: [say(email.action === 'connect' ? `Enter this code in Show Tracker. You then sign in to ${email.method} to connect it.` : `Enter this code in Show Tracker to stop signing in with ${email.method}.`), digits(email.code), note('Not you?', `Don't share the code. ${NOT_YOU}`), fine(CODE_FINE)], reason: account }
    case 'planned': return { subject: `Your Show Tracker account will be deleted on ${deletionDay(email.due)}`, preview: email.byMember ? 'You can still change your mind.' : 'An administrator scheduled this. You can appeal the decision.', eyebrow: 'Account', heading: 'Your account is scheduled to be deleted',
      parts: [say(email.byMember ? 'You asked us to delete your account. Until then you can sign in to keep it or download your data.' : 'An administrator scheduled your account to be deleted. Until then you can sign in to download your data or appeal the decision.'),
        fact('Deleted on', deletionDay(email.due)), link(email.byMember ? 'Keep my account' : 'See your options', open('/auth/leaving')), ...(email.byMember ? [note('Not you?', `Sign in and keep your account. ${NOT_YOU}`)] : [])], reason: account }
    case 'reminder': return { subject: `Your Show Tracker account will be deleted on ${deletionDay(email.due)}`, preview: 'This is the last reminder.', eyebrow: 'Account', heading: 'Your account will be deleted soon',
      parts: [say(`After this your data can’t be brought back. ${email.locked || (email.suspended && email.byMember) ? heldOptions(email) : email.suspended ? 'Until then you can appeal.'
        : email.byMember ? 'Sign in before then to keep your account or download your data.' : 'Sign in before then to download your data.'}`),
      fact('Deleted on', deletionDay(email.due)), ...(email.locked ? [] : [email.suspended ? link('See your options', open('/auth/suspended')) : link('Sign in', open('/auth/leaving'))])], reason: account }
    case 'released': return { subject: `Your Show Tracker account will be deleted on ${deletionDay(email.due)}`, preview: 'The deletion was on hold and now goes ahead.', eyebrow: 'Account', heading: 'Your account is scheduled to be deleted',
      parts: [say('The deletion of your account was on hold. An administrator reviewed it, and it goes ahead.'), fact('Deleted on', deletionDay(email.due)),
        ...(email.byMember ? [say(`You asked for it. ${email.suspended || email.locked ? heldOptions(email) : 'Changed your mind? Sign in before then to keep your account.'}`)] : email.locked ? [say(heldOptions(email))] : []),
        ...(email.locked ? [] : [link('See your options', open(email.suspended ? '/auth/suspended' : '/auth/leaving'))])], reason: account }
    case 'kept': return { subject: 'Your Show Tracker account stays', preview: 'Nothing was deleted.', eyebrow: 'Account', heading: 'Your account stays',
      parts: [say('You kept your account. Nothing was deleted, and other members can see you again.'), link('Open Show Tracker', open('/'))], reason: account }
    case 'stopped': return { subject: 'Your Show Tracker account stays', preview: 'Nothing was deleted.', eyebrow: 'Account', heading: 'Your account stays',
      parts: [say('An administrator stopped the deletion of your account. Nothing was deleted, and other members can see you again.'), link('Open Show Tracker', open('/'))], reason: account }
    case 'stopped_for_member': return { subject: 'Your Show Tracker account stays', preview: 'Nothing was deleted.', eyebrow: 'Account', heading: 'Your account stays',
      parts: [say('An administrator stopped the deletion of your account, as you asked. Nothing was deleted.'), say(`Your account is still ${email.suspended ? 'suspended' : 'locked'}, so you can’t sign in yet.`),
        note('Didn’t ask for this?', 'Message an administrator.'), ...(email.suspended ? [link('See your options', open('/auth/suspended'))] : [])], reason: account }
    case 'deleted': return { subject: 'Your Show Tracker account was deleted', preview: 'This is the last email about it.', eyebrow: 'Account', heading: 'Your account was deleted',
      parts: [say('Your account and your personal data were deleted. Shows, artists and venues you added stay, without your name.'), say('Copies can remain in our protected backups until those are replaced, normally within 90 days. They are used only to recover the service.'),
        say('Discord announcements that were already posted may still include your name.'),
        say('If you join again, you can use this address for a new account. The registration rules at that time will apply.')], reason: 'You got this email because the account with this address was deleted. It is the last one.' }
    case 'suspended': return { subject: 'Your Show Tracker account was suspended', preview: 'You can appeal the decision.', eyebrow: 'Account', heading: 'Your account was suspended',
      parts: [say('An administrator suspended your account, and you were signed out on every device. Nothing was deleted.'), say('If you think this is a mistake, you can appeal the decision.'), ...(email.held ? [say(ON_HOLD)] : []), link('Appeal decision', open('/auth/suspended'))], reason: account }
    case 'lifted': return email.deletion
      ? { subject: 'Your suspension was lifted', preview: 'Your account is still scheduled to be deleted.', eyebrow: 'Account', heading: 'Your suspension was lifted',
        parts: [say(`${email.locked ? '' : 'You can sign in again. '}Your account is still scheduled to be deleted${email.deletion.byMember ? ', as you asked' : ''}.`),
          ...(email.deletion.held ? [say(ON_HOLD)] : [fact('Deleted on', deletionDay(email.deletion.due))]),
          // No page is open to them while they are locked out.
          email.locked ? say(heldOptions({ byMember: email.deletion.byMember, suspended: false })) : link('See your options', open('/auth/leaving'))], reason: account }
      : { subject: 'You can use Show Tracker again', preview: 'Your suspension was lifted.', eyebrow: 'Account', heading: 'Your suspension was lifted',
        parts: [say('Sign in to use Show Tracker again. Everything is as you left it.'), link('Sign in', open('/auth/login'))], reason: account }
    case 'answered': return { subject: 'An answer to your appeal', preview: 'An administrator answered your appeal.', eyebrow: 'Account', heading: email.state === 'resolved' ? 'Your appeal was resolved' : 'Your appeal was declined',
      parts: [fact('Answer', email.answer),
        // An answer changes nothing by itself, whichever it is: both say how the account stands now.
        say(`${email.about === 'suspension' ? (email.state === 'declined' ? 'Your account stays suspended.' : 'Your account is still suspended until an administrator lifts it.') : 'Your account is still scheduled to be deleted.'}${email.state === 'resolved' ? ' You get another email if that changes.' : ''}`),
        ...(email.held ? [say(ON_HOLD)] : []),
        ...(email.about === 'deletion' && email.due && !email.held ? [fact('Deleted on', deletionDay(email.due)), link('Download your data', open('/auth/leaving'))] : [])], reason: account }
    case 'method_added': return { subject: `${email.method} was added to your Show Tracker account`, preview: 'If this was you, there’s nothing else to do.', eyebrow: 'Security notice', heading: `You can now sign in with ${email.method}`,
      parts: [say(`${email.method} was connected to your account. Your other sign-in methods still work.`), note('Not you?', NOT_YOU), link('Reset password', open('/auth/forgot-password'))], reason: security }
    case 'method_removed': return { subject: `${email.method} was removed from your Show Tracker account`, preview: 'If this was you, there’s nothing else to do.', eyebrow: 'Security notice', heading: `${email.method} was removed`,
      parts: [say(`You can’t sign in with ${email.method} anymore. Your other devices were signed out.`), note('Not you?', NOT_YOU), link('Reset password', open('/auth/forgot-password'))], reason: security }
  }
}

export function buildAccountEmail(email: AccountEmail, to: { name: string | null; siteOrigin: string }): RenderedEmail {
  const { subject, preview, eyebrow, heading, parts, reason } = compose(email, to.siteOrigin)
  const name = inviterLabel(to.name), hello = name ? [say(`Hi ${name},`)] : []
  return {
    subject,
    html: renderEmail({ subject, preheaderHtml: escapeHtml(preview), eyebrow, headingHtml: escapeHtml(heading), blocks: [...hello, ...parts].map((part) => part.html), reasonHtml: escapeHtml(reason), siteOriginHtml: escapeHtml(to.siteOrigin) }),
    text: [heading, '', ...[...hello, ...parts].flatMap((part) => [...part.text, '']), textFooter(reason, to.siteOrigin)].join('\n') + '\n',
  }
}

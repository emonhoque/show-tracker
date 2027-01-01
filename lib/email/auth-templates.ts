// The Supabase Auth email templates (E2 to E9 of the approved handoff), as Go templates for the Supabase dashboard
// (B-122, DEC-466 D-7, D-12). scripts/email-templates.mjs writes them to supabase/templates/; a test keeps the files in step.
//
// Verified against the application and Supabase (D-12) and adapted where the board assumed something V2 does not have:
// - Links use the existing handler: {{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=<type>. Confirming never
//   signs anyone in, and recovery keeps its isolated session (AUTH-D02); nothing here changes that.
// - Link and code lifetimes are the hosted email OTP expiry, 3600 seconds (DR-022): "1 hour".
// - V2 has no list of sign-in methods and no unlink in account settings, so "check or remove the sign-in methods" became
//   "message an administrator", who can remove a linked identity (E4, E6, E8, E9).
// - The administrator contact is the community's Discord server (D-10), in place of the board's [ADMIN CONTACT EMAIL].
// - Confirming and resetting carry a code beside the link (FT-0380): both use the same one-time token, so whichever is used first spends
//   the other. The reset's code stays out of its subject and preview line, which a locked phone shows.
// - {{ .Provider }} arrives in lower case ("google", "discord"); the templates spell the names.
//
// Template expressions are written raw on purpose: they are not values, and Supabase fills and escapes them.

import {
  button, code, escapeHtml, facts, inlineLink, notice, numberedList, paragraph, renderEmail, smallPrint, EMAIL_SUPPORT_SHORT,
} from '@/lib/email/layout'

const SITE = '{{ .SiteURL }}'
const EMAIL = '{{ .Email }}'
const PROVIDER = '{{ if eq .Provider "google" }}Google{{ else if eq .Provider "discord" }}Discord{{ else }}{{ .Provider }}{{ end }}'
const confirmLink = (type: string) => `${SITE}/auth/confirm?token_hash={{ .TokenHash }}&amp;type=${type}`
const FORGOT = `${SITE}/auth/forgot-password`
const RESET_INLINE = inlineLink('reset your password', FORGOT)
const ONE_HOUR = 'The link works once and expires in 1 hour.'
const CODE_ONE_HOUR = 'The code and the link work once and expire in 1 hour.'
const TOKEN = '{{ .Token }}'
const esc = escapeHtml

export interface AuthTemplate {
  /** File name under supabase/templates/. */
  file: string
  /** The template's name in the Supabase dashboard (Authentication, Emails). */
  dashboard: string
  /** Whether it is an authentication email or a security notification there. */
  kind: 'Authentication' | 'Security notification'
  subject: string
  html: string
  /** The template variables the HTML or subject uses. */
  variables: string[]
}

function template(t: Omit<AuthTemplate, 'variables'>): AuthTemplate {
  const variables = [...new Set([...`${t.subject}${t.html}`.matchAll(/\.(SiteURL|TokenHash|Token|Email|NewEmail|OldEmail|Provider)\b/g)].map((m) => `.${m[1]}`))].sort()
  return { ...t, variables }
}

export const AUTH_TEMPLATES: AuthTemplate[] = [
  template({
    file: 'confirm-signup.html', dashboard: 'Confirm sign up', kind: 'Authentication',
    subject: 'Confirm your Show Tracker email address',
    html: renderEmail({
      subject: 'Confirm your Show Tracker email address',
      preheaderHtml: esc('Confirm this address to finish creating your account. The code expires in 1 hour.'),
      eyebrow: 'Account',
      headingHtml: 'Confirm your email address',
      blocks: [
        paragraph('Enter this code where you created your account.'),
        code(TOKEN),
        facts([['Email address', EMAIL]]),
        paragraph('Or use the link instead:'),
        button('Confirm email address', confirmLink('signup')),
        smallPrint(esc(`${CODE_ONE_HOUR} The link doesn't sign you in: afterwards, sign in with your email address and password. Didn't create an account? Ignore this email.`)),
      ],
      reasonHtml: 'You got this email because someone signed up for Show Tracker with this address.',
      siteOriginHtml: SITE,
    }),
  }),
  template({
    file: 'reset-password.html', dashboard: 'Reset password', kind: 'Authentication',
    subject: 'Reset your Show Tracker password',
    html: renderEmail({
      subject: 'Reset your Show Tracker password',
      preheaderHtml: 'Choose a new password. The code expires in 1 hour.',
      eyebrow: 'Account',
      headingHtml: 'Choose a new password',
      blocks: [
        paragraph('Someone asked to reset the password for the Show Tracker account that uses this address.'),
        facts([['Account', EMAIL]]),
        paragraph('Enter this code on the reset page, with your new password.'),
        code(TOKEN),
        paragraph('Or use the link instead:'),
        button('Choose a new password', confirmLink('recovery')),
        notice(esc("Didn't ask for this?"), 'Ignore this email. Your password stays the same.'),
        smallPrint(`${CODE_ONE_HOUR} Never share the code. After you choose a new password, sign in again with it.`),
      ],
      reasonHtml: 'You got this email because a password reset was requested for this address.',
      siteOriginHtml: SITE,
    }),
  }),
  template({
    file: 'change-email.html', dashboard: 'Change email address', kind: 'Authentication',
    subject: 'Confirm the change to your Show Tracker email',
    html: renderEmail({
      subject: 'Confirm the change to your Show Tracker email',
      preheaderHtml: 'Both addresses must confirm before the change finishes. The link expires in 1 hour.',
      eyebrow: 'Account',
      headingHtml: 'Confirm the email address change',
      blocks: [
        paragraph('Someone asked to change the sign-in email for a Show Tracker account. This email goes to both addresses below.'),
        facts([['From', EMAIL], ['To', '{{ .NewEmail }}']]),
        paragraph('The change finishes only after both addresses confirm.'),
        button('Confirm email change', confirmLink('email_change')),
        notice(esc("Didn't ask for this?"), esc("Don't confirm. Someone may have access to your account, so ") + RESET_INLINE + ` and ${EMAIL_SUPPORT_SHORT}.`),
        smallPrint(ONE_HOUR),
      ],
      reasonHtml: 'You got this email because this address is part of a requested sign-in email change.',
      siteOriginHtml: SITE,
    }),
  }),
  template({
    file: 'reauthentication.html', dashboard: 'Reauthentication', kind: 'Authentication',
    subject: 'Your Show Tracker verification code',
    html: renderEmail({
      subject: 'Your Show Tracker verification code',
      preheaderHtml: esc("Enter the code in Show Tracker to confirm it's you. It expires in 1 hour."),
      eyebrow: 'Verification',
      headingHtml: 'Your verification code',
      blocks: [
        paragraph(esc("Enter this code in Show Tracker to confirm it's you.")),
        code('{{ .Token }}'),
        notice('Never share this code.', 'No one from Show Tracker will ask you for it.'),
        smallPrint(esc("The code expires in 1 hour. Didn't ask for a code? Don't enter it anywhere. A code is only sent to a signed-in session, so ") + RESET_INLINE + ` and ${EMAIL_SUPPORT_SHORT}.`),
      ],
      reasonHtml: 'You got this email because a verification code was requested for this address.',
      siteOriginHtml: SITE,
    }),
  }),
  template({
    file: 'password-changed.html', dashboard: 'Password changed', kind: 'Security notification',
    subject: 'Your Show Tracker password was changed',
    html: renderEmail({
      subject: 'Your Show Tracker password was changed',
      preheaderHtml: esc("If this was you, there's nothing else to do."),
      eyebrow: 'Security notice',
      headingHtml: 'Your password was changed',
      blocks: [
        paragraph('The password for this Show Tracker account was changed.'),
        facts([['Account', EMAIL]]),
        paragraph(esc("If this was you, there's nothing else to do.")),
        notice(esc("Wasn't you?"), esc(`Reset your password now with the button below. Then ${EMAIL_SUPPORT_SHORT}, who can check the sign-in methods on your account and remove any you don't recognise.`)),
        button('Reset password', FORGOT),
      ],
      reasonHtml: 'You got this email because the password changed on the account that uses this address.',
      siteOriginHtml: SITE,
    }),
  }),
  template({
    file: 'email-changed.html', dashboard: 'Email address changed', kind: 'Security notification',
    subject: 'Your Show Tracker sign-in email was changed',
    html: renderEmail({
      subject: 'Your Show Tracker sign-in email was changed',
      preheaderHtml: esc("Your account now signs in with a new address. If this was you, there's nothing else to do."),
      eyebrow: 'Security notice',
      headingHtml: 'Your sign-in email was changed',
      blocks: [
        paragraph('The Show Tracker account that used this address now signs in with a new one.'),
        facts([['Old address', '{{ .OldEmail }}'], ['New address', EMAIL]]),
        paragraph(esc("If this was you, there's nothing else to do.")),
        notice(esc("Wasn't you?"), esc(`Right away, ${EMAIL_SUPPORT_SHORT} and include both addresses shown above. Password resets now go to the new address, so you may not be able to recover the account on your own.`)),
      ],
      reasonHtml: 'You got this email because this address was the sign-in email for the account.',
      siteOriginHtml: SITE,
    }),
  }),
  template({
    file: 'identity-linked.html', dashboard: 'Identity linked', kind: 'Security notification',
    subject: `${PROVIDER} sign-in was added to your Show Tracker account`,
    html: renderEmail({
      subject: 'A sign-in method was added to your Show Tracker account',
      preheaderHtml: esc("If this was you, there's nothing else to do."),
      eyebrow: 'Security notice',
      headingHtml: `${PROVIDER} sign-in was added`,
      blocks: [
        paragraph(`You can now sign in to this Show Tracker account with ${PROVIDER}.`),
        facts([['Account', EMAIL], ['Sign-in method added', PROVIDER]]),
        paragraph(esc("If this was you, there's nothing else to do.")),
        notice(esc("Wasn't you?"), esc("Resetting your password alone won't remove ") + `${PROVIDER} sign-in. Please do both:` + numberedList([
          'Reset your password with the button below.',
          `${EMAIL_SUPPORT_SHORT[0].toUpperCase()}${EMAIL_SUPPORT_SHORT.slice(1)} and ask them to remove ${PROVIDER} sign-in from your account.`,
        ])),
        button('Reset password', FORGOT),
      ],
      reasonHtml: 'You got this email because a sign-in method changed on the account that uses this address.',
      siteOriginHtml: SITE,
    }),
  }),
  template({
    file: 'identity-unlinked.html', dashboard: 'Identity unlinked', kind: 'Security notification',
    subject: `${PROVIDER} sign-in was removed from your Show Tracker account`,
    html: renderEmail({
      subject: 'A sign-in method was removed from your Show Tracker account',
      preheaderHtml: esc("If this was you, there's nothing else to do."),
      eyebrow: 'Security notice',
      headingHtml: `${PROVIDER} sign-in was removed`,
      blocks: [
        paragraph(`${PROVIDER} can no longer be used to sign in to this Show Tracker account.`),
        facts([['Account', EMAIL], ['Sign-in method removed', PROVIDER]]),
        paragraph(esc("If this was you, there's nothing else to do.")),
        notice(esc("Wasn't you?"), 'Someone may have access to your account. ' + RESET_INLINE.replace('reset your password', 'Reset your password') + `, then ${EMAIL_SUPPORT_SHORT}, who can check the sign-in methods on your account.`),
      ],
      reasonHtml: 'You got this email because a sign-in method changed on the account that uses this address.',
      siteOriginHtml: SITE,
    }),
  }),
]

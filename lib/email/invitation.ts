// The invitation email (E1 of the approved handoff), sent by the application through Resend (B-122, DEC-466).
// It never contains the administrator's private note or email address (D-3): only their display name, which falls back
// to "A Show Tracker administrator". Every value is escaped. Pure: safe to import in tests and previews.

import { ADMIN_TIME_ZONE } from '@/lib/admin-time'
import {
  button, escapeHtml, facts, paragraph, renderEmail, smallPrint, textFooter, EMAIL_GROUP,
} from '@/lib/email/layout'

export const INVITATION_SUBJECT = `You're invited to join ${EMAIL_GROUP} on Show Tracker`
export const INVITER_FALLBACK = 'A Show Tracker administrator'
const INVITER_MAX = 60

export interface InvitationEmailInput {
  /** The inviting administrator's display name, or null when they have none. */
  inviterName: string | null
  /** The invited address (already normalized). */
  email: string
  expiresAt: Date
  /** The absolute signup link, including the single-use token. */
  signupUrl: string
  /** The absolute origin for the footer links, e.g. https://edmadoptionclinic.org */
  siteOrigin: string
}

export interface RenderedEmail { subject: string; html: string; text: string }

/** A display name is chosen by its member: keep one printable line of reasonable length, or use the fallback. */
export function inviterLabel(name: string | null | undefined): string | null {
  const cleaned = (name ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim()
  if (!cleaned) return null
  return cleaned.length > INVITER_MAX ? `${cleaned.slice(0, INVITER_MAX - 1).trimEnd()}…` : cleaned
}

function parts(date: Date) {
  const get = (options: Intl.DateTimeFormatOptions) => Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: ADMIN_TIME_ZONE, ...options })
    .formatToParts(date).map((p) => [p.type, p.value]))
  const d = get({ weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
  const t = get({ hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })
  return { day: `${d.weekday}, ${d.month} ${d.day}`, year: d.year, time: `${t.hour}:${t.minute} ${t.dayPeriod} ${t.timeZoneName}` }
}

/** "Saturday, December 19, 2026, 9:15 PM EST", in the application's time zone. */
export function formatInvitationExpiry(date: Date): string {
  const p = parts(date)
  return `${p.day}, ${p.year}, ${p.time}`
}

/** "Saturday, December 19", for the preview line. */
export function formatInvitationDay(date: Date): string {
  return parts(date).day
}

export function buildInvitationEmail(input: InvitationEmailInput): RenderedEmail {
  const inviter = inviterLabel(input.inviterName)
  const expires = formatInvitationExpiry(input.expiresAt)
  const until = formatInvitationDay(input.expiresAt)
  const who = inviter ?? INVITER_FALLBACK

  const heading = "You're invited to join us on Show Tracker"
  const intro = `Hi there! ${who} invited you to Show Tracker, the private, invite-only space where the ${EMAIL_GROUP} group keeps track of the shows we go to together: upcoming concerts, RSVPs, new releases and year-end recaps.`
  const start = "We'd love to have you with us. To get started, create a password, or continue with Google or Discord using this same address."
  const fine = "This link works once and only for this address, so please don't forward it. Weren't expecting an invitation? You can safely ignore this email. No account is created unless you sign up."
  const reason = inviter
    ? `You got this email because ${inviter}, a Show Tracker administrator for ${EMAIL_GROUP}, invited this address.`
    : `You got this email because a Show Tracker administrator for ${EMAIL_GROUP} invited this address.`
  const preheader = `${inviter ?? "We"} would love for you to join us. Your invitation is open until ${until}.`

  const url = escapeHtml(input.signupUrl)
  const html = renderEmail({
    subject: INVITATION_SUBJECT,
    preheaderHtml: escapeHtml(preheader),
    eyebrow: 'Invitation',
    headingHtml: escapeHtml(heading),
    blocks: [
      paragraph(escapeHtml(intro)),
      facts([['Invitation for', escapeHtml(input.email)], ['Expires', escapeHtml(expires)]]),
      paragraph(escapeHtml(start)),
      button('Accept invitation', url),
      smallPrint(escapeHtml(fine)),
    ],
    reasonHtml: escapeHtml(reason),
    siteOriginHtml: escapeHtml(input.siteOrigin),
  })

  const text = [
    heading, '',
    intro, '',
    `Invitation for: ${input.email}`,
    `Expires: ${expires}`, '',
    start, '',
    'Accept the invitation:',
    input.signupUrl, '',
    fine, '',
    textFooter(reason, input.siteOrigin),
  ].join('\n') + '\n'

  return { subject: INVITATION_SUBJECT, html, text }
}

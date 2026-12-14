// Transactional email layout (B-122, DEC-466 D-12): the approved Claude Design handoff "Show Tracker emails"
// (version 1797137806-ca28), rebuilt for email clients. Monochrome palette, text wordmark and no web fonts. The one image
// is the Tally mark before the wordmark (DEC-500 D-6): a 28 px tile at a permanent production address, decorative
// (empty alt), so a client that blocks images still shows the text wordmark.
//
// Client adaptations (permitted by D-12 as minor): tables for layout, so Outlook for Windows keeps the 600 px column;
// a table-cell button so the dark fill survives Outlook; light colors inline with dark overrides in a style block for
// clients that honor prefers-color-scheme (Apple Mail, iOS Mail, Outlook for Mac) and Outlook.com's data-ogsc/ogsb
// attributes. Gmail ignores both and applies its own dark adjustment to the light version, which stays readable.
//
// Pure and client-safe: no environment, no network. Every value that is not a literal of this module must reach it
// already escaped (`escapeHtml`), or be a Supabase template variable written by auth-templates.ts.

import { EMAIL_LOGO_URL } from '@/lib/brand/assets'

export const EMAIL_FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"
const MONO = "ui-monospace, 'SF Mono', Menlo, Consolas, 'Courier New', monospace"

/** The Monochrome theme's roles, as mapped by the handoff (light inline, dark as overrides). */
export const EMAIL_PALETTE = {
  light: { outer: '#f6f6f6', card: '#ffffff', box: '#f6f6f6', border: '#c6c6c6', bar: '#141414', barText: '#ffffff', text: '#141414', muted: '#3d3d3d', subtle: '#5c5c5c', button: '#1f1f1f', buttonText: '#ffffff' },
  dark: { outer: '#151515', card: '#1e1e1e', box: '#282828', border: '#424242', bar: '#f2f2f2', barText: '#141414', text: '#f2f2f2', muted: '#b8b8b8', subtle: '#a3a3a3', button: '#ececec', buttonText: '#141414' },
} as const

export const EMAIL_SENDER = 'Show Tracker <no-reply@edmadoptionclinic.org>'
export const EMAIL_GROUP = 'EDM Adoption Clinic'
/** D-10: replies are not read; help comes from the administrators in the community's Discord server. */
export const EMAIL_SUPPORT_LINE = "This is a no-reply address, so replies aren't read. Need help? Message an administrator in the EDM Adoption Clinic Discord server."
export const EMAIL_SUPPORT_SHORT = 'message an administrator in the EDM Adoption Clinic Discord server'
export const EMAIL_BRAND_LINE = 'Show Tracker · EDM Adoption Clinic · edmadoptionclinic.org'

export function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

const L = EMAIL_PALETTE.light
const D = EMAIL_PALETTE.dark

/** One piece of the card. `html` receives the bottom margin it should leave (0 for the last block). */
export type EmailBlock = (marginBottom: number) => string

export const paragraph = (html: string): EmailBlock => (mb) =>
  `<p class="st-text" style="margin:0 0 ${mb}px;font-family:${EMAIL_FONT};font-size:16px;line-height:1.5;color:${L.text}">${html}</p>`

/** Label and value rows in a bordered box; a fixed-layout table so a long address wraps instead of widening the card. */
export const facts = (rows: [label: string, valueHtml: string][]): EmailBlock => (mb) => {
  const cells = rows.map(([label, value], i) => {
    const rule = i < rows.length - 1 ? `border-bottom:1px solid ${L.border};` : ''
    return `<tr><td class="st-rule" style="${rule}padding:12px 16px;font-family:${EMAIL_FONT}">` +
      `<div class="st-subtle" style="margin:0 0 2px;font-size:13px;line-height:1.4;font-weight:700;color:${L.subtle}">${label}</div>` +
      `<div class="st-text" style="font-size:16px;line-height:1.4;font-weight:700;color:${L.text};overflow-wrap:anywhere;word-break:break-word">${value}</div>` +
      `</td></tr>`
  }).join('')
  return `<table role="presentation" class="st-box" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;table-layout:fixed;margin:0 0 ${mb}px;border:1px solid ${L.border};border-radius:4px;background:${L.box};border-collapse:separate">${cells}</table>`
}

/** A notice: bordered in the text color, bold lead-in. `bodyHtml` may contain a list. */
export const notice = (leadIn: string, bodyHtml: string): EmailBlock => (mb) =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin:0 0 ${mb}px;border-collapse:separate"><tr>` +
  `<td class="st-notice" style="border:1px solid ${L.text};border-radius:4px;background:${L.box};padding:14px 16px;font-family:${EMAIL_FONT};font-size:15px;line-height:1.5;color:${L.text}">` +
  `<strong>${leadIn}</strong> ${bodyHtml}</td></tr></table>`

export const numberedList = (itemsHtml: string[]) =>
  `<ol style="margin:8px 0 0;padding:0 0 0 22px">${itemsHtml.map((item, i) => `<li style="margin:0 0 ${i < itemsHtml.length - 1 ? 4 : 0}px">${item}</li>`).join('')}</ol>`

/** A button with the copy-and-paste fallback link under it. `href` must already be escaped. */
export const button = (label: string, href: string): EmailBlock => (mb) =>
  `<table role="presentation" class="st-btn-table" cellpadding="0" cellspacing="0" border="0" style="margin:0;border-collapse:separate"><tr>` +
  `<td class="st-btn-cell" align="center" bgcolor="${L.button}" style="border-radius:4px;background:${L.button}">` +
  `<a class="st-btn" href="${href}" target="_blank" style="display:inline-block;padding:0 28px;font-family:${EMAIL_FONT};font-size:16px;font-weight:700;line-height:48px;color:${L.buttonText};text-decoration:none;border-radius:4px">${label}</a>` +
  `</td></tr></table>` +
  `<p class="st-muted" style="margin:20px 0 4px;font-family:${EMAIL_FONT};font-size:14px;line-height:1.5;color:${L.muted}">Button not working? Copy and paste this link into your browser:</p>` +
  `<p style="margin:0 0 ${mb}px;font-family:${EMAIL_FONT};font-size:14px;line-height:1.6;word-break:break-all;overflow-wrap:anywhere">` +
  `<a class="st-text" href="${href}" target="_blank" style="color:${L.text};text-decoration:underline">${href}</a></p>`

/** A one-time code, large and spaced. The spacing is letter-spacing, so it copies as the bare digits. */
export const code = (valueHtml: string): EmailBlock => (mb) =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin:0 0 ${mb}px;border-collapse:separate"><tr>` +
  `<td class="st-box st-text" align="center" style="border:1px solid ${L.border};border-radius:4px;background:${L.box};padding:18px 16px;font-family:${MONO};font-size:34px;font-weight:700;line-height:1.2;letter-spacing:0.35em;color:${L.text}">${valueHtml}</td></tr></table>`

/** The closing small print, above a divider. Always the card's last block. */
export const smallPrint = (html: string): EmailBlock => () =>
  `<p class="st-muted st-rule" style="margin:28px 0 0;padding:20px 0 0;border-top:1px solid ${L.border};font-family:${EMAIL_FONT};font-size:14px;line-height:1.5;color:${L.muted}">${html}</p>`

/** A link inside running text: inherits the color, underlined. `href` must already be escaped. */
export const inlineLink = (label: string, href: string) => `<a href="${href}" target="_blank" style="color:inherit;text-decoration:underline">${label}</a>`

export interface EmailDocument {
  /** Shown as the document title. Plain text; escaped here. */
  subject: string
  /** The inbox preview line. Plain text or a template expression; escaped by the caller when it holds values. */
  preheaderHtml: string
  eyebrow: string
  headingHtml: string
  blocks: EmailBlock[]
  /** "You got this email because …", already escaped. */
  reasonHtml: string
  /** The site's origin for the footer links: an escaped absolute origin, or a template expression. */
  siteOriginHtml: string
}

const DARK_RULES: [selector: string, color?: string, background?: string, border?: string][] = [
  ['.st-bg', undefined, D.outer],
  ['.st-frame', undefined, D.card, D.border],
  ['.st-bar', D.barText, D.bar],
  ['.st-text', D.text],
  ['.st-muted', D.muted],
  ['.st-subtle', D.subtle],
  ['.st-box', undefined, D.box, D.border],
  ['.st-rule', undefined, undefined, D.border],
  ['.st-notice', D.text, D.box, D.text],
  ['.st-btn-cell', undefined, D.button],
  ['.st-btn', D.buttonText],
]

function darkCss(): string {
  const media = DARK_RULES.map(([selector, color, background, border]) =>
    `${selector}{${color ? `color:${color} !important;` : ''}${background ? `background:${background} !important;` : ''}${border ? `border-color:${border} !important;` : ''}}`).join('')
  // Outlook.com marks the dark-adjusted colors with these attributes; giving them our values keeps the approved dark palette.
  const outlook = DARK_RULES.flatMap(([selector, color, background]) => [
    ...(color ? [`[data-ogsc] ${selector}{color:${color} !important;}`] : []),
    ...(background ? [`[data-ogsb] ${selector}{background:${background} !important;}`] : []),
  ]).join('')
  return `@media (prefers-color-scheme: dark){${media}}${outlook}`
}

const PHONE_CSS = '@media only screen and (max-width:600px){' +
  '.st-outer{padding:16px 12px 28px !important}.st-band{padding:16px 20px !important}.st-card{padding:28px 20px !important}' +
  '.st-h{font-size:22px !important}.st-foot{padding:24px 8px 0 !important;font-size:14px !important}' +
  '.st-btn-table{width:100% !important}.st-btn{display:block !important;text-align:center !important}}'

/** A run of invisible characters after the preheader, so clients do not pad the preview with the body's first words. */
const PREHEADER_PAD = '&#847;&zwnj;&nbsp;'.repeat(60)

export function renderEmail(doc: EmailDocument): string {
  const blocks = doc.blocks.map((block, i) => block(i === doc.blocks.length - 1 ? 0 : 24)).join('\n')
  const footerLink = (label: string, path: string) =>
    `<a class="st-subtle" href="${doc.siteOriginHtml}${path}" target="_blank" style="display:inline-block;padding:6px 0;color:${L.subtle};text-decoration:underline">${label}</a>`
  return `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no, date=no, address=no, email=no">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${escapeHtml(doc.subject)}</title>
<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><![endif]-->
<style>
:root{color-scheme:light dark;supported-color-schemes:light dark}
body{margin:0 !important;padding:0 !important;width:100% !important;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%}
table{border-collapse:collapse;mso-table-lspace:0;mso-table-rspace:0}
a{color:inherit}
${PHONE_CSS}
${darkCss()}
</style>
</head>
<body class="st-bg" style="margin:0;padding:0;background:${L.outer}">
<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all">${doc.preheaderHtml}${PREHEADER_PAD}</div>
<table role="presentation" class="st-bg" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${L.outer}" style="width:100%;background:${L.outer}">
<tr><td class="st-outer" align="center" style="padding:40px 40px 48px">
<!--[if mso]><table role="presentation" width="600" align="center" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;margin:0 auto">
<tr><td class="st-frame" style="border:1px solid ${L.border};background:${L.card}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%">
<tr><td class="st-bar st-band" bgcolor="${L.bar}" style="background:${L.bar};color:${L.barText};padding:18px 40px;font-family:${EMAIL_FONT};font-size:20px;font-weight:800;line-height:1.2;letter-spacing:-0.02em"><img src="${EMAIL_LOGO_URL}" width="28" height="28" alt="" style="display:inline-block;vertical-align:middle;border:0;border-radius:6px;margin:-4px 10px 0 0">Show Tracker</td></tr>
<tr><td class="st-card" style="padding:36px 40px;text-align:left">
<p class="st-subtle" style="margin:0 0 8px;font-family:${EMAIL_FONT};font-size:13px;font-weight:700;line-height:1.4;color:${L.subtle}">${doc.eyebrow}</p>
<h1 class="st-h st-text" style="margin:0 0 14px;font-family:${EMAIL_FONT};font-size:26px;font-weight:800;line-height:1.2;letter-spacing:-0.01em;color:${L.text}">${doc.headingHtml}</h1>
${blocks}
</td></tr>
</table>
</td></tr>
<tr><td class="st-foot st-subtle" style="padding:24px 4px 0;font-family:${EMAIL_FONT};font-size:13px;line-height:1.6;color:${L.subtle};text-align:left">
<p style="margin:0 0 6px">${doc.reasonHtml}</p>
<p style="margin:0 0 6px">${EMAIL_SUPPORT_LINE.replace(/'/g, '&#39;')}</p>
<p style="margin:4px 0 6px">${footerLink('Privacy', '/privacy')}&nbsp;&nbsp;·&nbsp;&nbsp;${footerLink('Terms', '/terms')}</p>
<p style="margin:0;font-weight:700">${EMAIL_BRAND_LINE}</p>
</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>
`
}

/** The plain-text footer that goes with every text alternative. */
export function textFooter(reason: string, siteOrigin: string): string {
  return ['--', reason, EMAIL_SUPPORT_LINE, `Privacy: ${siteOrigin}/privacy`, `Terms: ${siteOrigin}/terms`, EMAIL_BRAND_LINE].join('\n')
}

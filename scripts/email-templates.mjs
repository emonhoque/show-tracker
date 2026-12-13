// Writes the Supabase Auth email templates from lib/email/auth-templates.ts (B-122, DEC-466 D-7).
//
//   node scripts/email-templates.mjs            write supabase/templates/*.html and MANIFEST.json
//   node scripts/email-templates.mjs --check    exit 1 if the committed files differ from the source (CI runs the same check as a test)
//   node scripts/email-templates.mjs --preview <dir>
//                                              also write previews with sample values (light, for a browser) and the invitation
//                                              email with its plain text; synthetic data only. Keep <dir> outside the repository
//                                              or under the git-ignored .local/.
//
// The dashboard is updated by hand from these files (supabase/templates/README.md). Nothing here talks to Supabase.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../', import.meta.url))
const OUT = join(ROOT, 'supabase/templates')
import { AUTH_TEMPLATES, templateFiles } from './lib/email-template-files.mjs'

const args = process.argv.slice(2)
const files = await templateFiles()
if (args[0] === '--check') {
  const stale = [...files].filter(([name, content]) => !existsSync(join(OUT, name)) || readFileSync(join(OUT, name), 'utf8').replace(/\r\n/g, '\n') !== content).map(([name]) => name)
  if (stale.length) { console.error(`Out of date: ${stale.join(', ')}. Run node scripts/email-templates.mjs`); process.exit(1) }
  console.log(`${files.size} files match lib/email/auth-templates.ts`)
} else {
  mkdirSync(OUT, { recursive: true })
  for (const [name, content] of files) writeFileSync(join(OUT, name), content)
  console.log(`Wrote ${files.size} files to supabase/templates`)
  if (args[0] === '--preview') {
    if (!args[1]) throw new Error('--preview needs a directory')
    await writePreviews(resolve(args[1]))
  }
}

async function writePreviews(dir) {
  const { buildInvitationEmail } = await import('../lib/email/invitation.ts')
  mkdirSync(dir, { recursive: true })
  const site = 'https://edmadoptionclinic.org'
  const sample = {
    '{{ .SiteURL }}': site, '{{ .TokenHash }}': 'pkce_0000000000000000000000000000000000000000', '{{ .Token }}': '482913',
    '{{ .Email }}': 'alex.morgan@example.com', '{{ .NewEmail }}': 'alex.new@example.com', '{{ .OldEmail }}': 'alex.old@example.com',
  }
  const fill = (text) => Object.entries(sample).reduce((out, [key, value]) => out.split(key).join(value),
    text.replace(/\{\{ if eq \.Provider "google" \}\}Google\{\{ else if eq \.Provider "discord" \}\}Discord\{\{ else \}\}\{\{ \.Provider \}\}\{\{ end \}\}/g, 'Google'))
  const index = []
  for (const t of AUTH_TEMPLATES) {
    writeFileSync(join(dir, t.file), fill(t.html))
    index.push(`<li><a href="${t.file}">${t.dashboard}</a>: ${fill(t.subject)}</li>`)
  }
  const invitation = buildInvitationEmail({
    inviterName: 'Jordan', email: 'alex.morgan@example.com', expiresAt: new Date('2026-12-20T02:15:00Z'),
    signupUrl: `${site}/auth/signup?token=${'0'.repeat(64)}`, siteOrigin: site,
  })
  writeFileSync(join(dir, 'invitation.html'), invitation.html)
  writeFileSync(join(dir, 'invitation.txt'), invitation.text)
  index.unshift(`<li><a href="invitation.html">Invitation</a> (<a href="invitation.txt">text</a>): ${invitation.subject}</li>`)
  writeFileSync(join(dir, 'index.html'), `<!DOCTYPE html><meta charset="utf-8"><title>Email previews</title><ul>${index.join('')}</ul>\n`)
  console.log(`Wrote previews to ${dir}`)
}

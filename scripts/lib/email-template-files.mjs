// The Supabase Auth email template files, built from lib/email/auth-templates.ts (B-122). Shared by
// scripts/email-templates.mjs (writes them) and tests/administration/invitation-email.test.mjs (checks the committed copies).
import { createHash } from 'node:crypto'
import '../../tests/helpers/app/load-app-typescript.mjs'

export const { AUTH_TEMPLATES } = await import('../../lib/email/auth-templates.ts')

/** File name to content: one HTML file per template, and MANIFEST.json with each subject, variables and hash. */
export async function templateFiles() {
  const files = new Map(AUTH_TEMPLATES.map((t) => [t.file, t.html]))
  const manifest = AUTH_TEMPLATES.map((t) => ({
    file: t.file, dashboard: t.dashboard, kind: t.kind, subject: t.subject, variables: t.variables,
    sha256: createHash('sha256').update(t.html).digest('hex'),
  }))
  files.set('MANIFEST.json', JSON.stringify({ source: 'lib/email/auth-templates.ts', templates: manifest }, null, 2) + '\n')
  return files
}

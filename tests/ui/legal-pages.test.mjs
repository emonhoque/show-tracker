// Privacy policy and terms of service (freeze change FC-041): two public pages, readable without a session or an
// invitation, linked from the sign-in screens and Settings → Privacy, holding no member data.
// Synthetic checks only; no network and no Supabase.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const root = new URL('../../', import.meta.url)
const read = (path) => readFileSync(new URL(path, root), 'utf8')
const { LEGAL_PATHS, isLegalPath, isPublicPath } = await import('../../lib/supabase/public-paths.ts')
const { isUsernameGatedRequest } = await import('../../lib/username-gate.ts')

function withNodeEnv(value, fn) {
  const previous = process.env.NODE_ENV
  process.env.NODE_ENV = value
  try {
    return fn()
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = previous
  }
}

test('the two legal pages are public in every environment, so the proxy never sends a visitor to sign in', () => {
  assert.deepEqual([...LEGAL_PATHS], ['/privacy', '/terms'])
  for (const env of ['production', 'development', 'test']) {
    for (const path of LEGAL_PATHS) assert.equal(withNodeEnv(env, () => isPublicPath(path)), true, `${env} ${path}`)
  }
})

test('only those exact paths are opened up', () => {
  for (const path of ['/privacy/x', '/privacy-policy', '/privacyx', '/terms/', '/terms/x', '/my-profile/settings/privacy', '/shows', '/']) {
    assert.equal(isLegalPath(path), false, path)
    assert.equal(withNodeEnv('production', () => isPublicPath(path)), false, path)
  }
})

test('a signed-in member who has not finished onboarding can still read them', () => {
  for (const path of LEGAL_PATHS) assert.equal(isUsernameGatedRequest('GET', path), false, path)
  assert.equal(isUsernameGatedRequest('GET', '/shows'), true)
})

test('the pages read nothing about the visitor: no session, database or member module', () => {
  for (const path of ['app/(legal)/layout.tsx', 'app/(legal)/privacy/page.tsx', 'app/(legal)/terms/page.tsx', 'components/LegalLinks.tsx']) {
    const source = read(path)
    assert.ok(!/@\/lib\/(supabase|auth)|next\/headers|cookies\(|getAccount|fetch\(/.test(source), path)
  }
})

test('they render outside the member shell, with a way back and their own links', () => {
  const navigation = read('components/AppNavigation.tsx')
  assert.match(navigation, /if \(isLegalPath\(pathname\)\) return children/)
  const layout = read('app/(legal)/layout.tsx')
  assert.match(layout, /<Link href="\/">.*Back to Show Tracker<\/Link>/)
  assert.match(layout, /<main id="main-content"/)
  assert.match(layout, /<LegalLinks \/>/)
  // A signed-out visitor is not asked for account preferences (no 401); a member keeps the server-rendered appearance.
  assert.match(read('components/ThemeProvider.tsx'), /!path\.startsWith\('\/dev\/'\) && !isLegalPath\(path\)\)/)
})

test('the sign-in screens and Settings → Privacy link to both pages; the application footer does not', () => {
  const links = read('components/LegalLinks.tsx')
  assert.match(links, /<Link href="\/privacy"[^>]*>Privacy Policy<\/Link>/)
  assert.match(links, /<Link href="\/terms"[^>]*>Terms of Service<\/Link>/)
  assert.match(read('app/auth/layout.tsx'), /<LegalLinks \/>/)
  const footer = read('components/AppNavigation.tsx').match(/<footer[\s\S]*?<\/footer>/)?.[0] ?? ''
  assert.doesNotMatch(footer, /LegalLinks|\/privacy|\/terms/)
  const settings = read('components/settings/LegalSettingsLinks.tsx')
  assert.match(settings, /href: '\/privacy', label: 'Privacy Policy'/)
  assert.match(settings, /href: '\/terms', label: 'Terms of Service'/)
  const privacyPanel = read('components/settings/SettingsWorkspace.tsx').match(/case 'privacy':[\s\S]*?<\/SettingsPanel>/)?.[0] ?? ''
  assert.match(privacyPanel, /<LegalSettingsLinks \/>/)
})

test('each page covers the sections the owner asked for', () => {
  const headings = (path) => [...read(path).matchAll(/<h2>([^<]+)<\/h2>/g)].map((match) => match[1].replace(/&rsquo;/g, "'"))
  assert.deepEqual(headings('app/(legal)/privacy/page.tsx'), [
    'Information we collect', 'How we use your information', 'Who can see your information', 'Service providers',
    'Cookies and local storage', 'How your information is stored and protected', 'Retention and account deletion',
    'Your requests', 'Children', 'Changes to this policy', 'Contact',
  ])
  assert.deepEqual(headings('app/(legal)/terms/page.tsx'), [
    'Eligibility and access', 'Your account', 'Acceptable use', 'Your content', 'Event information',
    'Ticketing and external links', 'Intellectual property', 'Availability and limitation of liability',
    'Suspension and termination', 'Changes to these terms', 'Contact',
  ])
  const privacy = read('app/(legal)/privacy/page.tsx')
  for (const provider of ['Supabase', 'Resend', 'Vercel', 'Google', 'Discord', 'Spotify', 'Apple Music']) {
    assert.ok(privacy.includes(`<strong>${provider}</strong>`), provider)
  }
})

test('no acceptance checkbox or consent tracking is added', () => {
  for (const path of ['app/(legal)/privacy/page.tsx', 'app/(legal)/terms/page.tsx', 'app/auth/AuthForm.tsx', 'app/auth/layout.tsx']) {
    assert.ok(!/type="checkbox"|CheckboxField|consent|accept_terms|acceptedTerms/i.test(read(path)), path)
  }
})

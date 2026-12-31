// Browser titles, the generic link preview and indexing (Bundle 7B final corrections, DEC-395, SEC-034).
// - Every page is named "Page Name - Show Tracker" (lib/page-title.ts). Titles are resolved here with Next.js's own
//   metadata resolver over the real layouts of each page, because the template's reach is Next.js's rule, not ours.
// - Detail pages keep a generic metadata title and name their record in the tab with components/DocumentTitle.tsx, from
//   the read the page already makes. Next.js resolves page metadata for every link it prefetches, so no page computes
//   metadata per request: a name there would cost a database read for each link on screen.
// - A shared link shows one generic preview for every address. Only the root layout sets Open Graph and Twitter fields,
//   and the only preview image is app/opengraph-image.png. Nothing reaches a signed-out fetcher but the sign-in page.
// - Nothing is indexed: robots metadata, the X-Robots-Tag header, and robots.txt, which lets link-preview fetchers read
//   pages but never the API or the one-time sign-in links.
// Synthetic fixtures only; no network and no Supabase.
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { createRequire, registerHooks } from 'node:module'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { act, createElement } from 'react'
import { transpileTsx, stubResolution } from '../helpers/app/tsx-loader.mjs'
import { installDom } from '../helpers/ui/jsdom-env.mjs'
import '../helpers/app/load-app-typescript.mjs'

const root = new URL('../../', import.meta.url)
const read = (path) => readFileSync(new URL(path, root), 'utf8')
const require = createRequire(import.meta.url)
// Next.js's own modules import `server-only`, which its bundler provides; Node gets Next.js's empty stand-in.
const serverOnly = pathToFileURL(require.resolve('next/dist/compiled/server-only/empty.js')).href
const stubs = {
  // The membership probe is covered in tests/administration/active-member.test.mjs; here the session stands for an active member.
  '@/lib/active-member.server': "import { getAuthenticatedUser } from '@/lib/supabase/server'; export const getActiveMember = () => getAuthenticatedUser()",
  '@/lib/supabase/server': 'export const getAuthenticatedUser = async () => globalThis.metadataSession; export const readAsMember = async (read) => { const { supabase, user } = await getAuthenticatedUser(); return user ? { supabase, user, value: await read({ supabase, user }) } : { supabase, user: null } }',
  'next/navigation': `
    export const redirect = (path) => { throw Object.assign(new Error('redirect'), { redirectTo: path }) }
    export const notFound = () => { throw Object.assign(new Error('not found'), { notFound: true }) }`,
  'next/font/local': 'export default () => ({ variable: "font-satoshi", className: "" })',
  'next/headers': 'export const cookies = async () => ({ get: () => undefined })',
  '@/components/AppNavigation': 'export const AppNavigation = () => null',
  '@/components/AppSpeedInsights': 'export const AppSpeedInsights = () => null',
  '@/components/ServiceWorkerRegistration': 'export const ServiceWorkerRegistration = () => null',
  '@/components/InstalledZoomGuard': 'export const InstalledZoomGuard = () => null',
  '@/lib/navigation-history': 'export const NavigationHistory = () => null',
  '@/components/ThemeProvider': 'export const ThemeProvider = ({ children }) => children',
  '@/components/account/AccountStatus': 'export const AdminStatusProvider = ({ children }) => children',
  '@/components/explore/ExploreAvailability': 'export const ExploreAvailabilityProvider = ({ children }) => children',
  '@/lib/explore/load': 'export const exploreAvailable = () => false',
  '@/components/ActivityNote': 'export const ActivityNote = () => null',
  '@/components/features/FeatureSync': 'export const FeatureSync = () => null',
  '@/components/features/FeatureVisibility': 'export const FeatureVisibilityProvider = ({ children }) => children',
  '@/components/links/LinkServices': 'export const LinkServicesProvider = ({ children }) => children',
  '@/components/ui/toast': 'export const ToastProvider = ({ children }) => children',
  '@/components/achievements/UnlockToast': 'export const UnlockToast = () => null',
  '@/components/notifications/NotificationsProvider': 'export const NotificationsProvider = ({ children }) => children; export const NotificationToasts = () => null',
  '@/components/introduction/IntroductionGate': 'export const IntroductionGate = () => null',
  '@/components/introduction/IntroductionStatus': 'export const IntroductionStatusProvider = ({ children }) => children',
  '@/components/install/InstallCapture': 'export const InstallCapture = () => null',
  '@/components/launch-splash/LaunchSplash': 'export const LaunchSplash = () => null',
  '@/components/DeviceChoices': 'export const DeviceChoices = () => null',
  '@/components/offline/OfflineSync': 'export const OfflineSync = () => null',
  '@/components/offline/OfflineNotice': 'export const OfflineNotice = () => null',
  '@/lib/auth/account': 'export const getAccountShell = async () => ({ member: null, introduction: null, companion: [], readAt: 0 })',
  '@/lib/notifications/unread.server': 'export const readUnreadCount = async () => null',
  '@/components/MemberProfileView': 'export const MemberProfileView = () => null',
  '@/components/ShowDetail': 'export const ShowDetail = () => null',
  '@/components/ArtistDetail': 'export const ArtistDetail = () => null',
  '@/components/VenueDetail': 'export const VenueDetail = () => null',
  '@/components/SeriesDetail': 'export const SeriesDetail = () => null',
  // Titles do not depend on the data a page brings (lib/page-answers.server.tsx): the pages render without it here.
  '@/lib/page-answers': 'export const AnswerMemory = () => null',
  '@/lib/page-answers.server': 'export const PageAnswers = ({ children }) => children',
  '@/lib/member-profile-read': 'export const readMemberProfile = async (supabase, id) => globalThis.memberRead(id)',
}
const detailPages = { show: 'app/shows/[id]/page.tsx', artist: 'app/artists/[id]/page.tsx', venue: 'app/venues/[id]/page.tsx', group: 'app/series/[id]/page.tsx' }
const memberPages = { username: 'app/member/[username]/page.tsx', id: 'app/member/id/[id]/page.tsx' }
const tsxModules = ['app/layout.tsx', 'components/DocumentTitle.tsx', ...Object.values(detailPages), ...Object.values(memberPages)].map((path) => new URL(path, root).href)
const same = (a, b) => decodeURIComponent(a) === decodeURIComponent(b)
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'server-only') return { shortCircuit: true, url: serverOnly }
    const stubbed = stubResolution(stubs, specifier)
    if (stubbed) return stubbed
    if (specifier.endsWith('.css')) return { shortCircuit: true, url: 'data:text/javascript,' }
    if (specifier.startsWith('@/app/api/')) return { shortCircuit: true, url: 'data:text/javascript,export const GET = async () => Response.json({})' }
    if (specifier === '@/components/DocumentTitle') return next(new URL('components/DocumentTitle.tsx', root).href, context)
    return next(specifier, context)
  },
  load(url, context, next) {
    return tsxModules.some((module) => same(module, url)) ? transpileTsx(url) : next(url, context)
  },
})

const { accumulateMetadata } = require('next/dist/lib/metadata/resolve-metadata.js')
const { metadata: rootMetadata } = await import('../../app/layout.tsx')
const titles = await import('../../lib/page-title.ts')
const { DocumentTitle } = await import('../../components/DocumentTitle.tsx')
const { resolveEntityPage, resolveNamedEntityPage } = await import('../../lib/entity-route.ts')
const pageModules = Object.fromEntries(await Promise.all(Object.entries({ ...detailPages, ...memberPages })
  .map(async ([key, path]) => [key, await import(new URL(path, root).href)])))
const { isPublicPath } = await import('../../lib/supabase/public-paths.ts')

// ---- Every page is named ----------------------------------------------------------------------------------------
function files(dir, found = []) {
  for (const name of readdirSync(new URL(dir, root))) {
    const path = `${dir}${name}`
    if (statSync(new URL(path, root)).isDirectory()) files(`${path}/`, found)
    else found.push(path)
  }
  return found
}
const appFiles = files('app/').filter((path) => !path.startsWith('app/api/'))
const pages = appFiles.filter((path) => path.endsWith('/page.tsx'))

/** The title a page or layout source declares: a plain name, or a lib/page-title.ts helper with its name. */
function declaredTitle(source) {
  const match = source.match(/export const metadata: Metadata = \{\s*title: (?:'([^']+)'|(sectionTitle|rootPageTitle)\('([^']+)'\))/)
  if (!match) return null
  return match[1] !== undefined ? { helper: null, name: match[1] } : { helper: match[2], name: match[3] }
}
const metadataOf = (declared) => (declared ? { title: declared.helper ? titles[declared.helper](declared.name) : declared.name } : null)

// The decided name of every page (DEC-395). A page named by a segment layout is a client page (it cannot export
// metadata) or renders inside that layout. A `record` page has a generic name and puts its record's name in the tab.
const expected = {
  'app/page.tsx': 'Home',
  'app/shows/page.tsx': { layout: 'app/shows/layout.tsx', title: 'Shows' },
  'app/shows/[id]/page.tsx': { record: 'Show' },
  'app/shows/history/page.tsx': 'Past shows you went to',
  'app/profile/goals/bucket-list/page.tsx': 'Bucket list',
  'app/artists/[id]/page.tsx': { record: 'Artist' },
  'app/artists/spotify/[spotifyId]/page.tsx': 'Artist',
  'app/venues/[id]/page.tsx': { record: 'Venue' },
  'app/series/[id]/page.tsx': { record: 'Group' },
  'app/shows/[id]/day/page.tsx': { record: 'Concert Day' },
  'app/series/[id]/festival/page.tsx': { record: 'Festival Mode' },
  'app/companion/page.tsx': 'Today',
  'app/member/[username]/page.tsx': { record: 'Member Profile' },
  'app/member/id/[id]/page.tsx': { record: 'Member Profile' },
  'app/music/page.tsx': 'Music',
  'app/notifications/page.tsx': 'Notification Center',
  'app/profile/page.tsx': { layout: 'app/profile/layout.tsx', title: 'My Profile' },
  'app/profile/journal/page.tsx': { layout: 'app/profile/journal/layout.tsx', title: 'Journal' },
  // A private card's page names no show in the tab, and so none in the browser's history.
  'app/profile/journal/new/page.tsx': 'New card',
  'app/profile/journal/[id]/page.tsx': 'Card',
  'app/profile/journal/[id]/edit/page.tsx': 'Edit card',
  'app/profile/studio/page.tsx': { layout: 'app/profile/studio/layout.tsx', title: 'Studio' },
  'app/profile/studio/stubs/new/page.tsx': 'Ticket',
  'app/profile/studio/stubs/[id]/page.tsx': 'Ticket stub',
  'app/profile/studio/festivals/new/page.tsx': 'New festival',
  'app/profile/studio/festivals/[id]/page.tsx': 'Dream festival',
  'app/profile/merch/page.tsx': { layout: 'app/profile/merch/layout.tsx', title: 'My Merch' },
  'app/profile/spending/page.tsx': { layout: 'app/profile/spending/layout.tsx', title: 'Spending' },
  'app/profile/badges/page.tsx': { layout: 'app/profile/badges/layout.tsx', title: 'My Badges' },
  'app/explore/page.tsx': 'Explore',
  'app/explore/[key]/page.tsx': 'Explore',
  'app/profile/goals/page.tsx': { layout: 'app/profile/goals/layout.tsx', title: 'Goals' },
  'app/profile/passport/page.tsx': { layout: 'app/profile/passport/layout.tsx', title: 'Passport' },
  'app/profile/recap/page.tsx': { layout: 'app/profile/recap/layout.tsx', title: 'My Recap' },
  'app/profile/settings/page.tsx': { layout: 'app/profile/settings/layout.tsx', title: 'Settings' },
  'app/profile/settings/account/page.tsx': 'Account',
  'app/profile/settings/appearance/page.tsx': 'Appearance',
  'app/profile/settings/calendar/page.tsx': 'Calendar',
  'app/profile/settings/offline/page.tsx': 'This app',
  'app/profile/settings/features/page.tsx': 'Features',
  'app/offline/page.tsx': 'Saved shows',
  'app/profile/settings/notifications/page.tsx': 'Notifications',
  'app/profile/settings/privacy/page.tsx': 'Privacy',
  'app/profile/settings/your-corrections/page.tsx': 'Your corrections',
  'app/profile/settings/admin/page.tsx': 'Administration',
  'app/profile/settings/admin/shows/page.tsx': 'Show Management',
  'app/profile/settings/admin/artists/page.tsx': 'Artist Management',
  'app/profile/settings/admin/releases/page.tsx': 'Release Management',
  'app/profile/settings/admin/venues/page.tsx': 'Venue Management',
  'app/profile/settings/admin/groups/page.tsx': 'Group Management',
  'app/profile/settings/admin/bulk-importer/page.tsx': 'Import & Export',
  'app/profile/settings/admin/registration/page.tsx': 'Registration & Members',
  'app/profile/settings/admin/badges/page.tsx': 'Secret Badges',
  'app/profile/settings/admin/explore/page.tsx': 'Explore',
  'app/profile/settings/admin/journal/page.tsx': { redirectOnly: true },
  'app/profile/settings/admin/access/page.tsx': 'Access Management',
  'app/profile/settings/admin/corrections/page.tsx': 'Corrections',
  'app/profile/settings/admin/studio/page.tsx': 'Studio',
  'app/profile/settings/admin/integrations/page.tsx': 'Integrations & Jobs',
  'app/profile/settings/admin/data/page.tsx': 'Data Management',
  'app/profile/settings/admin/infrastructure/page.tsx': 'Infrastructure',
  'app/profile/settings/admin/audit/page.tsx': 'Audit Log',
  'app/(legal)/privacy/page.tsx': 'Privacy Policy',
  'app/(legal)/terms/page.tsx': 'Terms of Service',
  'app/auth/confirm/page.tsx': 'Confirm Email Link',
  'app/auth/login/page.tsx': 'Sign In',
  'app/auth/signup/page.tsx': 'Sign Up',
  'app/auth/forgot-password/page.tsx': 'Forgot Password',
  'app/auth/reset-password/page.tsx': 'Reset Password',
  'app/auth/verify-email/page.tsx': 'Check Your Email',
  'app/auth/setup-profile/page.tsx': 'Set Up Profile',
  'app/auth/home-screen/page.tsx': 'Add to Home Screen',
  'app/auth/leaving/page.tsx': 'Account Deletion',
  'app/auth/suspended/page.tsx': 'Account Suspended',
  'app/auth/username/page.tsx': 'Choose a Username',
  'app/dev/ui-kit/page.tsx': 'UI Kit (development only)',
  'app/dev/ui-kit/frame/[name]/page.tsx': 'UI Kit frame (development only)',
  // Old addresses that only ever redirect render nothing to name.
  'app/music/bucket-list/page.tsx': { redirectOnly: true },
  'app/profile/badges/admin/page.tsx': { redirectOnly: true },
  'app/profile/invitations/admin/page.tsx': { redirectOnly: true },
  'app/profile/settings/admin/invitations/page.tsx': { reexports: 'app/profile/invitations/admin/page.tsx' },
  'app/profile/settings/registration/page.tsx': { redirectOnly: true },
}

/** The title Next.js gives a page: its metadata items are the layouts of every segment above it, then the page. */
async function resolvedTitle(page, pageMetadata) {
  const segments = page.split('/').slice(0, -1)
  const items = segments.map((_, index) => {
    const layout = `${segments.slice(0, index + 1).join('/')}/layout.tsx`
    if (layout === 'app/layout.tsx') return rootMetadata
    return existsSync(new URL(layout, root)) ? metadataOf(declaredTitle(read(layout))) : null
  })
  const metadata = await accumulateMetadata('/', [...items, pageMetadata].map((item) => [item, null]), '/', { trailingSlash: false, isStaticMetadataRouteFile: false })
  return metadata.title.absolute
}

test('every page has its decided name, resolved by Next.js as "Name - Show Tracker"; a new page must be added here', async () => {
  assert.deepEqual([...pages].sort(), Object.keys(expected).sort(), 'the inventory covers every page and nothing else')
  for (const [page, want] of Object.entries(expected)) {
    const source = read(page)
    const client = /^['"]use client['"]/.test(source)
    const name = typeof want === 'string' ? want : want.record
    if (name) {
      const declared = declaredTitle(source)
      assert.equal(declared?.name, name, page)
      assert.equal(await resolvedTitle(page, metadataOf(declared)), `${name} - Show Tracker`, page)
      assert.equal(/<DocumentTitle /.test(source), Boolean(want.record), `${page}: only record pages name the tab themselves`)
      if (want.record) assert.ok(source.includes(`<DocumentTitle page="${name}" `), `${page}: DocumentTitle knows the page's generic name`)
    } else if (want.layout) {
      assert.equal(declaredTitle(source), null, `${page} is named by its layout`)
      assert.equal(declaredTitle(read(want.layout))?.name, want.title, want.layout)
      assert.ok(page.startsWith(want.layout.replace('layout.tsx', '')), `${want.layout} wraps ${page}`)
      assert.equal(await resolvedTitle(page, null), `${want.title} - Show Tracker`, page)
    } else if (want.redirectOnly) {
      assert.match(source, /\n {2}redirect\((?:settingsRedirectHref\(|'\/profile\/)/, page)
      assert.ok(!/\breturn\b/.test(source), `${page} renders nothing`)
    } else {
      assert.equal(source.trim(), `export { default } from '@/${want.reexports.replace(/\.tsx$/, '')}'`, page)
      assert.equal(expected[want.reexports].redirectOnly, true)
    }
    if (client) assert.ok(!/export const metadata/.test(source), `${page}: client pages cannot export metadata`)
  }
  // The not-found page names itself too (unknown addresses, DEC-274).
  assert.deepEqual(declaredTitle(read('app/not-found.tsx')), { helper: null, name: 'Page Not Found' })
  assert.equal(await resolvedTitle('app/_not-found/page.tsx', { title: 'Page Not Found' }), 'Page Not Found - Show Tracker')
})

test('names follow the convention: one template with an ASCII hyphen, layouts keep it, Home states its whole title', async () => {
  assert.deepEqual(rootMetadata.title, { default: 'EDM Adoption Clinic Show Tracker', template: '%s - Show Tracker' })
  assert.equal(titles.TITLE_TEMPLATE, '%s - Show Tracker')
  assert.equal(titles.pageTitle('Sample Night'), 'Sample Night - Show Tracker')
  const declared = appFiles.filter((path) => path.endsWith('.tsx')).map((path) => [path, declaredTitle(read(path))]).filter(([, title]) => title)
  const decided = Object.values(expected).map((want) => (typeof want === 'string' ? want : want.title ?? want.record)).filter(Boolean)
  assert.deepEqual([...new Set(declared.map(([, title]) => title.name))].sort(), [...new Set([...decided, 'Page Not Found'])].sort(), 'every name in the app is a decided one')
  for (const [path, { helper, name }] of declared) {
    assert.ok(!/show tracker/i.test(name), `${name} leaves the suffix to the template`)
    assert.match(name, /^[\x20-\x7e]+$/, `${name} is plain ASCII (no en or em dash)`)
    // A layout's plain title would end the template for every page below it (Next.js), so layouts use sectionTitle; the
    // root page is outside the root template's reach, so it states its whole title.
    if (path.endsWith('/layout.tsx')) assert.equal(helper, 'sectionTitle', path)
    else assert.equal(helper, path === 'app/page.tsx' ? 'rootPageTitle' : null, path)
  }
  // Next.js's resolver: the reason for the two helpers.
  const resolve = async (...chain) => (await accumulateMetadata('/', chain.map((item) => [item, null]), '/', { trailingSlash: false, isStaticMetadataRouteFile: false })).title.absolute
  assert.equal(await resolve(rootMetadata, { title: 'Shows' }, null, { title: 'Show' }), 'Show', 'a plain layout title ends the template')
  assert.equal(await resolve(rootMetadata, { title: titles.sectionTitle('Shows') }, null, { title: 'Show' }), 'Show - Show Tracker')
  assert.equal(await resolve(rootMetadata, { title: 'Home' }), 'Home', 'the root template does not reach the root page')
  assert.equal(await resolve(rootMetadata, { title: titles.rootPageTitle('Home') }), 'Home - Show Tracker')
  assert.equal(await resolve(rootMetadata, null, null), 'EDM Adoption Clinic Show Tracker', 'the default, for an address that names nothing')
  // No page escapes the convention with an absolute title or a template of its own.
  for (const path of appFiles.filter((path) => path.endsWith('.tsx') && path !== 'app/layout.tsx')) {
    assert.ok(!/absolute:|template:/.test(read(path)), path)
  }
})

test('no page computes its metadata per request, so a link prefetch never reads the database', () => {
  // Next.js resolves the metadata of every page a visible link points to. Static metadata costs nothing there.
  for (const path of appFiles.filter((path) => /\.(tsx?|mjs|js)$/.test(path))) {
    assert.ok(!/generateMetadata|generateViewport/.test(read(path)), path)
  }
  for (const path of ['/shows/sample-night', '/artists/the-sample-act', '/venues/sample-hall', '/series/sample-tour', '/member/sample_member', `/member/id/${USER}`, '/', '/music', '/profile']) {
    assert.equal(isPublicPath(path), false, `${path} needs a session (proxy.ts sends anyone else to sign in)`)
  }
})

// ---- Record names in the tab ------------------------------------------------------------------------------------
const ID = '30000000-0000-4000-8000-000000000003'
const USER = '30000000-0000-4000-8000-000000000009'
function session({ user = { id: USER }, slug = ID, row = null, rpcError = null, readError = null } = {}) {
  const calls = []
  globalThis.metadataSession = {
    user,
    supabase: {
      rpc: async (name, args) => {
        calls.push(['rpc', name, args])
        return rpcError ? { data: null, error: rpcError } : { data: slug, error: null }
      },
      from: (table) => ({
        select: (columns) => ({
          eq: (column, value) => ({
            maybeSingle: async () => {
              calls.push(['read', table, columns, column, value])
              if (readError) return { data: null, error: readError }
              // A read by slug finds the row only when it is that row's current slug.
              if (column === 'slug') return { data: row && row.slug === value ? { id: ID, ...row } : null, error: null }
              return { data: row, error: null }
            },
          }),
        }),
      }),
    },
  }
  return calls
}
const outcome = async (work) => {
  try {
    return await work
  } catch (error) {
    if (error.redirectTo) return { redirect: error.redirectTo }
    if (error.notFound) return { notFound: true }
    throw error
  }
}
const ENTITIES = [['show', 'shows', 'title'], ['artist', 'artists', 'artist_name'], ['venue', 'venues', 'name'], ['group', 'show_series', 'name']]

test('a detail page gets its record\'s name from the read that finds its slug: one query', async () => {
  for (const [type, table, column] of ENTITIES) {
    const calls = session({ row: { slug: 'readable', [column]: '  Sample Name ' } })
    assert.deepEqual(await resolveNamedEntityPage(type, 'readable'), { id: ID, name: 'Sample Name' }, type)
    assert.deepEqual(calls, [['read', table, `id, slug, ${column}`, 'slug', 'readable']], type)
    session({ row: { slug: 'readable', [column]: 'Sample Name' } })
    assert.equal(await resolveEntityPage(type, 'readable'), ID, `${type}: resolveEntityPage still returns the UUID`)
    for (const [label, setup, param] of [['blank', { row: { slug: 'readable', [column]: '  ' } }, 'readable'], ['missing', { row: { slug: 'readable' } }, 'readable'], ['failed read', { readError: { message: 'unavailable' } }, ID]]) {
      session(setup)
      assert.deepEqual(await resolveNamedEntityPage(type, param), { id: ID, name: null }, `${type}: ${label}`)
    }
    session({ user: null })
    assert.deepEqual(await resolveNamedEntityPage(type, ID), { id: ID, name: null }, `${type}: signed out reads nothing`)
    session({ row: { slug: 'current', [column]: 'Sample Name' } })
    assert.deepEqual(await outcome(resolveNamedEntityPage(type, ID, { tab: 'x' })), { redirect: `/${{ show: 'shows', artist: 'artists', venue: 'venues', group: 'series' }[type]}/current?tab=x` })
    session({ row: null })
    assert.deepEqual(await outcome(resolveNamedEntityPage(type, ID)), { notFound: true })
  }
})

const documentTitleOf = (element) => [element.props.children].flat().find((child) => child && child.type === DocumentTitle)?.props ?? null

test('detail pages render DocumentTitle with the record\'s name and their own generic name, and none when there is no readable name', async () => {
  for (const [type, , column] of ENTITIES) {
    session({ slug: ID, row: { slug: 'readable', [column]: ' Sample Name ' } })
    const page = await pageModules[type].default({ params: Promise.resolve({ id: 'readable' }), searchParams: Promise.resolve({}) })
    assert.deepEqual(documentTitleOf(page), { page: pageModules[type].metadata.title, name: 'Sample Name' }, type)
    session({ row: { slug: 'readable', [column]: ' ' } })
    assert.equal(documentTitleOf(await pageModules[type].default({ params: Promise.resolve({ id: 'readable' }), searchParams: Promise.resolve({}) })), null, `${type}: blank name`)
  }
  for (const [key, param] of [['username', { username: 'sample_member' }], ['id', { id: USER }]]) {
    member({ claim: key === 'username' ? { user_id: USER } : { username: null }, result: profile('  Sample Member ', key === 'username' ? 'sample_member' : null) })
    assert.deepEqual(documentTitleOf(await pageModules[key].default({ params: Promise.resolve(param) })), { page: 'Member Profile', name: 'Sample Member' }, key)
    assert.equal(pageModules[key].metadata.title, 'Member Profile', key)
    member({ claim: key === 'username' ? { user_id: USER } : { username: null }, result: profile('   ', key === 'username' ? 'sample_member' : null) })
    assert.equal(documentTitleOf(await pageModules[key].default({ params: Promise.resolve(param) })), null, `${key}: blank display name`)
  }
})

function member({ user = { id: USER }, claim = { user_id: USER }, result } = {}) {
  globalThis.metadataSession = {
    user,
    supabase: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: claim, error: null }) }) }) }) },
  }
  globalThis.memberRead = async () => result
}
const profile = (displayName, username) => ({ status: 'ok', data: { profile: { displayName, username } } })

test('DocumentTitle names the tab and keeps it named whenever the page\'s generic title comes up; leaving puts that back unless another is up', async () => {
  const env = installDom({ html: '<!doctype html><html><head><title>Show - Show Tracker</title></head><body><div id="root"></div></body></html>' })
  const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
  try {
    const { createRoot } = await import('react-dom/client')
    let rootNode = createRoot(document.getElementById('root'))
    await act(async () => { rootNode.render(createElement(DocumentTitle, { page: 'Show', name: 'Sample Night' })) })
    assert.equal(document.title, 'Sample Night - Show Tracker')
    // A full page load: Next.js's streamed metadata puts the generic title back after the page has named the tab.
    document.title = 'Show - Show Tracker'
    await settle()
    assert.equal(document.title, 'Sample Night - Show Tracker', 'taken back')
    document.head.replaceChildren(Object.assign(document.createElement('title'), { textContent: 'Show - Show Tracker' }))
    await settle()
    assert.equal(document.title, 'Sample Night - Show Tracker', 'taken back from a new title element too')
    await act(async () => { rootNode.render(createElement(DocumentTitle, { page: 'Show', name: 'Renamed Night' })) })
    assert.equal(document.title, 'Renamed Night - Show Tracker')
    await act(async () => { rootNode.unmount() })
    await settle()
    assert.equal(document.title, 'Show - Show Tracker', 'back to the generic title, for a next page that keeps it')
    assert.equal(document.querySelectorAll('title').length, 1)

    // A navigation whose head arrives after the page: the previous page's title is still up when the tab is named.
    document.title = 'Shows - Show Tracker'
    rootNode = createRoot(document.getElementById('root'))
    await act(async () => { rootNode.render(createElement(DocumentTitle, { page: 'Show', name: 'Sample Night' })) })
    assert.equal(document.title, 'Sample Night - Show Tracker')
    document.title = 'Show - Show Tracker'
    await settle()
    assert.equal(document.title, 'Sample Night - Show Tracker', 'this page\'s generic title is taken back whenever it arrives')
    await act(async () => { rootNode.unmount() })
    await settle()
    assert.equal(document.title, 'Show - Show Tracker', 'leaving restores this page\'s generic title, not the one before it')

    // A navigation that commits the page before its head: no title element yet, so none is created here.
    document.head.replaceChildren()
    rootNode = createRoot(document.getElementById('root'))
    await act(async () => { rootNode.render(createElement(DocumentTitle, { page: 'Show', name: 'Sample Night' })) })
    assert.equal(document.querySelectorAll('title').length, 0, 'no title element of its own')
    document.head.append(Object.assign(document.createElement('title'), { textContent: 'Show - Show Tracker' }))
    await settle()
    assert.equal(document.title, 'Sample Night - Show Tracker', 'named once the page\'s title element arrives')
    assert.equal(document.querySelectorAll('title').length, 1)
    document.head.replaceChildren()
    await act(async () => { rootNode.unmount() })
    assert.equal(document.querySelectorAll('title').length, 0, 'leaving without a title element creates none')
    document.head.append(Object.assign(document.createElement('title'), { textContent: 'Show - Show Tracker' }))

    rootNode = createRoot(document.getElementById('root'))
    await act(async () => { rootNode.render(createElement(DocumentTitle, { page: 'Show', name: 'Sample Night' })) })
    document.title = 'Music - Show Tracker' // Next.js puts up the next page's title before the old page's effects end
    await settle()
    assert.equal(document.title, 'Music - Show Tracker', 'another title is never taken over')
    await act(async () => { rootNode.unmount() })
    await settle()
    assert.equal(document.title, 'Music - Show Tracker')
  } finally {
    env.restore()
  }
})

// ---- One generic link preview -----------------------------------------------------------------------------------
test('the preview is the same generic card everywhere: only the root layout sets Open Graph and Twitter fields', () => {
  const description = 'Shows, RSVPs, new music, merch and yearly recaps for the EDM Adoption Clinic.'
  assert.equal(rootMetadata.description, description)
  assert.deepEqual(rootMetadata.openGraph, { type: 'website', siteName: 'EDM Adoption Clinic Show Tracker', title: 'Show Tracker', description, locale: 'en_US' })
  assert.deepEqual(rootMetadata.twitter, { card: 'summary_large_image', title: 'Show Tracker', description })
  assert.equal(rootMetadata.metadataBase, undefined, 'the image address follows the deployment (Next.js uses the Vercel URL)')
  for (const path of appFiles.filter((path) => /\.(tsx?|mjs|js)$/.test(path) && path !== 'app/layout.tsx')) {
    assert.ok(!/\bopenGraph\b|\btwitter\s*:|metadataBase/.test(read(path)), `${path} adds no preview fields of its own`)
  }
  const imageFiles = appFiles.filter((path) => /(opengraph|twitter)-image/.test(path)).sort()
  assert.deepEqual(imageFiles, ['app/opengraph-image.alt.txt', 'app/opengraph-image.png'], 'one static preview image, nothing generated per page')
})

test('the preview image is a 1200 x 630 PNG small enough for every platform, with alternative text', () => {
  const png = readFileSync(new URL('app/opengraph-image.png', root))
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'PNG signature')
  assert.equal(png.toString('ascii', 12, 16), 'IHDR')
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1200, 630])
  assert.ok(png.length < 1024 * 1024, `${png.length} bytes`)
  assert.equal(read('app/opengraph-image.alt.txt'), 'Show Tracker for the EDM Adoption Clinic')
})

// ---- Nothing is indexed ---------------------------------------------------------------------------------------
test('every response carries X-Robots-Tag noindex, and every page the robots metadata', () => {
  assert.deepEqual(rootMetadata.robots, { index: false, follow: false })
  const config = read('next.config.ts')
  const everyPath = config.slice(config.indexOf("source: '/:path*'"), config.indexOf('],', config.indexOf("source: '/:path*'")))
  assert.match(everyPath, /\{ key: 'X-Robots-Tag', value: 'noindex, nofollow' \}/)
  assert.equal(config.match(/X-Robots-Tag/g).length, 1, 'set once, for every path')
})

// RFC 9309: a fetcher obeys the group naming it, else the * group; the longest matching rule wins, Allow on a tie.
function robotsAllows(text, agent, path) {
  const groups = []
  let group = null
  let agentLine = false
  for (const line of text.split(/\r?\n/).map((line) => line.replace(/#.*/, '').trim()).filter(Boolean)) {
    const [, key, value] = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/)
    if (key.toLowerCase() === 'user-agent') {
      if (!agentLine) groups.push(group = { agents: [], rules: [] })
      group.agents.push(value.toLowerCase())
      agentLine = true
      continue
    }
    agentLine = false
    group.rules.push({ allow: key.toLowerCase() === 'allow', path: value })
  }
  const named = groups.filter((each) => each.agents.includes(agent.toLowerCase()))
  const rules = (named.length ? named : groups.filter((each) => each.agents.includes('*'))).flatMap((each) => each.rules)
  let best = null
  for (const rule of rules.filter((rule) => rule.path && path.startsWith(rule.path))) {
    if (!best || rule.path.length > best.path.length || (rule.path.length === best.path.length && rule.allow)) best = rule
  }
  return best ? best.allow : true
}

test('robots.txt keeps crawlers out and lets link-preview fetchers read pages, never the API or one-time links', () => {
  const robots = read('public/robots.txt')
  const pagesToPreview = ['/', '/auth/login', '/auth/login?next=%2Fshows%2Fsample-night', '/shows/sample-night', '/artists/the-sample-act', '/opengraph-image.png']
  const neverFetched = ['/api/shows', '/api/cron/apple-music-releases', '/auth/confirm?token_hash=x&type=signup', '/auth/callback?code=x']
  for (const crawler of ['Googlebot', 'bingbot', 'GPTBot', 'CCBot', 'Applebot', 'anything-else']) {
    for (const path of [...pagesToPreview, ...neverFetched]) assert.equal(robotsAllows(robots, crawler, path), false, `${crawler} ${path}`)
  }
  for (const fetcher of ['Twitterbot', 'facebookexternalhit', 'LinkedInBot', 'Slackbot-LinkExpanding', 'Slackbot', 'Discordbot', 'WhatsApp', 'TelegramBot', 'SkypeUriPreview']) {
    for (const path of pagesToPreview) assert.equal(robotsAllows(robots, fetcher, path), true, `${fetcher} ${path}`)
    for (const path of neverFetched) assert.equal(robotsAllows(robots, fetcher, path), false, `${fetcher} ${path}`)
  }
})

test('robots.txt, the preview image, the static scripts and the two health addresses are served without a session: the proxy never sees them', () => {
  const source = read('proxy.ts')
  const matcher = JSON.parse(`"${source.match(/matcher: \[\s*(?:\/\/[^\n]*\n\s*)*'([^']+)'/)[1].replace(/\\\\/g, '\\\\')}"`)
  const handledByProxy = (path) => new RegExp(`^${matcher}$`).test(path)
  // FC-054: the early install-prompt script loads on every page; through the proxy it was redirected to sign-in when signed out.
  for (const path of ['/robots.txt', '/opengraph-image.png', '/sw.js', '/install-capture.js', '/api/health', '/api/health/database']) assert.equal(handledByProxy(path), false, path)
  for (const path of ['/', '/shows/sample-night', '/auth/login', '/member/sample_member', '/api/healthy', '/api/health/', '/api/health/jobs', '/api/health/database/x', '/x/api/health']) assert.equal(handledByProxy(path), true, path)
})

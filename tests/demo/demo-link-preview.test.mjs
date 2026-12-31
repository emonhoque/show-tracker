// FC-054: the public demo's link preview. The demo is a Vercel Preview deployment of `demo-release` behind its own domain.
// For the static app/opengraph-image.png, Next.js resolves the image against VERCEL_BRANCH_URL on any Preview build, even
// with a metadataBase (resolve-url.js, getSocialImageMetadataBaseFallback), and that branch address sits behind Vercel's
// deployment protection, so shared demo links showed no image. In Demo Mode the root layout states the image and the
// address on the demo's public domain; a config-level image takes precedence over the file at the same level. Production
// gives none of this and keeps the file convention (tests/ui/page-metadata.test.mjs checks that metadata exactly).
// Resolved here with Next.js's own metadata resolver under a simulated Vercel Preview build. Synthetic values only.
import assert from 'node:assert/strict'
import { createRequire, registerHooks } from 'node:module'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { transpileTsx, stubResolution } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

const root = new URL('../../', import.meta.url)
const require = createRequire(import.meta.url)
const serverOnly = pathToFileURL(require.resolve('next/dist/compiled/server-only/empty.js')).href
const stubs = {
  '@/lib/supabase/project-guard': 'export const isDemoMode = () => globalThis.previewDemo === true',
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
  '@/lib/page-answers': 'export const AnswerMemory = () => null',
  '@/lib/auth/account': 'export const getAccountShell = async () => ({ member: null, introduction: null, companion: [], readAt: 0 })',
  '@/lib/notifications/unread.server': 'export const readUnreadCount = async () => null',
}
const layoutPath = new URL('app/layout.tsx', root).pathname
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'server-only') return { shortCircuit: true, url: serverOnly }
    return stubResolution(stubs, specifier) ?? (specifier.endsWith('.css') ? { shortCircuit: true, url: 'data:text/javascript,' } : next(specifier, context))
  },
  load(url, context, next) {
    return url.startsWith('file:') && new URL(url).pathname === layoutPath ? transpileTsx(url) : next(url, context)
  },
})

const { accumulateMetadata } = require('next/dist/lib/metadata/resolve-metadata.js')
const { DEMO_PUBLIC_ORIGIN } = await import('../../lib/demo/public-site.ts')
const layout = async (demo) => {
  globalThis.previewDemo = demo
  return (await import(new URL(`app/layout.tsx?demo=${demo}`, root).href)).metadata
}
const productionMetadata = await layout(false)
const demoMetadata = await layout(true)

/** What Next.js renders for the home page: the root layout plus the static app/opengraph-image.png at the same level. */
async function rendered(metadata) {
  const file = { url: '/opengraph-image.png?0123456789abcdef', type: 'image/png', width: 1200, height: 630, alt: 'Show Tracker for the EDM Adoption Clinic' }
  const items = [[metadata, { openGraph: [file], twitter: [file] }], [{}, null]]
  return accumulateMetadata('/', items, '/', { trailingSlash: false, isStaticMetadataRouteFile: false })
}

/** A Vercel Preview build of a branch, as the demo is built (synthetic branch address). */
async function onVercelPreview(fn) {
  const names = ['NODE_ENV', 'VERCEL_ENV', 'VERCEL_BRANCH_URL', 'VERCEL_URL', 'VERCEL_PROJECT_PRODUCTION_URL']
  const saved = Object.fromEntries(names.map((name) => [name, process.env[name]]))
  Object.assign(process.env, {
    NODE_ENV: 'production', VERCEL_ENV: 'preview',
    VERCEL_BRANCH_URL: 'sample-git-demo-release-sample.vercel.app', VERCEL_URL: 'sample-abc123-sample.vercel.app',
    VERCEL_PROJECT_PRODUCTION_URL: 'production.example.org',
  })
  try {
    return await fn()
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
}
const imageUrls = (images) => (images ?? []).map((image) => String(image.url))

test('the demo\'s public address is the custom domain, over HTTPS, with no path', () => {
  const url = new URL(DEMO_PUBLIC_ORIGIN)
  assert.equal(url.protocol, 'https:')
  assert.equal(url.origin, DEMO_PUBLIC_ORIGIN)
  assert.doesNotMatch(url.hostname, /vercel\.app$/, 'never a Vercel deployment or branch address (protected)')
})

test('Demo Mode: the preview names the public domain and its image, on a Vercel Preview build, for Open Graph and X', async () => {
  const metadata = await onVercelPreview(() => rendered(demoMetadata))
  const image = `${DEMO_PUBLIC_ORIGIN}/opengraph-image.png`
  assert.deepEqual(imageUrls(metadata.openGraph.images), [image])
  assert.deepEqual(imageUrls(metadata.twitter.images), [image])
  assert.equal(new URL(String(metadata.openGraph.url)).href, `${DEMO_PUBLIC_ORIGIN}/`)
  assert.equal(new URL(String(metadata.metadataBase)).href, `${DEMO_PUBLIC_ORIGIN}/`)
  assert.equal(metadata.openGraph.images[0].width, 1200)
  assert.equal(metadata.openGraph.images[0].height, 630)
  assert.equal(metadata.openGraph.images[0].alt, 'Show Tracker for the EDM Adoption Clinic')
  assert.ok(!JSON.stringify(metadata).includes('vercel.app'), 'no protected Vercel address anywhere in the preview')
})

test('production is unchanged: the file convention, resolved by Next.js against the production address', async () => {
  assert.equal(productionMetadata.metadataBase, undefined)
  assert.equal(Object.hasOwn(productionMetadata.openGraph, 'images'), false)
  assert.equal(Object.hasOwn(productionMetadata.openGraph, 'url'), false)
  assert.equal(Object.hasOwn(productionMetadata.twitter, 'images'), false)
  const names = ['NODE_ENV', 'VERCEL_ENV', 'VERCEL_PROJECT_PRODUCTION_URL']
  const saved = Object.fromEntries(names.map((name) => [name, process.env[name]]))
  Object.assign(process.env, { NODE_ENV: 'production', VERCEL_ENV: 'production', VERCEL_PROJECT_PRODUCTION_URL: 'production.example.org' })
  try {
    const metadata = await rendered(productionMetadata)
    assert.deepEqual(imageUrls(metadata.openGraph.images), ['https://production.example.org/opengraph-image.png?0123456789abcdef'])
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
  // The demo's Preview build without the correction: the protected branch address (the v2.0.3 finding).
  const uncorrected = await onVercelPreview(() => rendered(productionMetadata))
  assert.match(imageUrls(uncorrected.openGraph.images)[0], /^https:\/\/sample-git-demo-release-sample\.vercel\.app\//)
})

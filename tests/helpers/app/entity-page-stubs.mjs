// Stubs for rendering entity pages and release cards without Supabase: the session, the account and the router are fixtures.
// Importing this file registers the module hooks, so import it before the application modules under test.
import { registerHooks } from 'node:module'
import { transpileTsx, stubResolution } from './tsx-loader.mjs'
import './load-app-typescript.mjs'

const root = new URL('../../../', import.meta.url)
const reactUrl = JSON.stringify(import.meta.resolve('react'))
const stubs = {
  'server-only': '',
  // The membership probe is covered in tests/administration/active-member.test.mjs; here the session stands for an active member.
  '@/lib/active-member.server': "import { getAuthenticatedUser } from '@/lib/supabase/server'; export const getActiveMember = () => getAuthenticatedUser()",
  '@/lib/supabase/server': 'export const getAuthenticatedUser = async () => globalThis.maint15Session; export const readAsMember = async (read) => { const { supabase, user } = await getAuthenticatedUser(); return user ? { supabase, user, value: await read({ supabase, user }) } : { supabase, user: null } }',
  'next/navigation': `
    export const redirect = (path) => { throw Object.assign(new Error('redirect'), { redirectTo: path }) }
    export const notFound = () => { throw Object.assign(new Error('not found'), { notFound: true }) }`,
  '@/components/PressLink': `import { createElement } from ${reactUrl}
    export default function Link({ href, children, prefetch, ...rest }) { return createElement('a', { href: String(href), ...rest }, children) }`,
  'next/image': `import { createElement } from ${reactUrl}
    export default function Image({ src, alt }) { return createElement('img', { src: String(src), alt }) }`,
  '@/components/PosterViewer': 'export const PosterViewer = () => null',
  '@/components/ui/button': `import { createElement } from ${reactUrl}
    export const ActionButton = ({ children }) => children
    export const Button = ({ children }) => children`,
  '@/components/ui/badge': `import { createElement } from ${reactUrl}
    export const Badge = ({ children }) => createElement('span', null, children)`,
  '@/components/links/LinkServices': "export const useLinkServices = () => ({ services: { music: 'spotify', maps: 'google' } })",
  '@/components/SpotifyIcon': 'export const SpotifyIcon = () => null',
  '@/components/AppleMusicIcon': 'export const AppleMusicIcon = () => null',
  '@/components/SpotifyArtistDetail': 'export const SpotifyArtistDetail = () => null',
  '@/lib/auth/account': 'export const getAccountIdentity = async () => globalThis.maint15Member',
}
const tsxModules = ['components/ReleaseCard.tsx', 'app/artists/spotify/[spotifyId]/page.tsx', 'app/not-found.tsx'].map((path) => new URL(path, root).href)
registerHooks({
  resolve(specifier, context, next) {
    const stubbed = stubResolution(stubs, specifier)
    if (stubbed) return stubbed
    if (specifier.endsWith('.css')) return { shortCircuit: true, url: 'data:text/javascript,' }
    if (specifier.startsWith('@/')) {
      const path = new URL(specifier.slice(2), root).href
      return next(tsxModules.includes(path + '.tsx') ? path + '.tsx' : path + '.ts', context)
    }
    return next(specifier, context)
  },
  load(url, context, next) {
    if (!tsxModules.some((module) => decodeURIComponent(module) === decodeURIComponent(url))) return next(url, context)
    return transpileTsx(url)
  },
})

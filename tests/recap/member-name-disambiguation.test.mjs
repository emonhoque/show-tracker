// Members with the same display name in the Recap trend chart's member choices (FT-0027): told apart by username, as the Shows list's
// People filter already does (FT-0029). A name that is there once gets nothing added; ids and selection stay keyed by member.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { transpileTsx, stubResolution } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

const root = new URL('../../', import.meta.url)
const react = JSON.stringify(import.meta.resolve('react'))
const stubs = {
  // The chart's drawing needs a browser; its member choices and table do not.
  recharts: `const none = () => null; export const ResponsiveContainer = none, LineChart = none, Line = none, XAxis = none, YAxis = none, CartesianGrid = none, Tooltip = none`,
  '@/components/ui/avatar': `export const Avatar = () => null`,
  'next/image': `export default function Image() { return null }`,
  'next/navigation': 'export const useRouter = () => ({ push() {} }); export const usePathname = () => "/profile/recap"',
  'next/dynamic': 'export default function dynamic() { return () => null }',
  '@/components/PressLink': `import { createElement } from ${react}; export default function Link({ href, children, prefetch, ...rest }) { return createElement('a', { href: String(href), ...rest }, children) }`,
}
registerHooks({
  resolve(specifier, context, next) {
    const stubbed = stubResolution(stubs, specifier)
    if (stubbed) return stubbed
    if (specifier.endsWith('.css')) return { shortCircuit: true, url: 'data:text/javascript,' }
    if (specifier.startsWith('@/')) {
      const base = fileURLToPath(new URL(specifier.slice(2), root))
      for (const extension of ['.tsx', '.ts']) if (existsSync(base + extension)) return { shortCircuit: true, url: new URL(specifier.slice(2) + extension, root).href }
    }
    if (specifier.startsWith('.') && context.parentURL?.startsWith(root.href) && !/\.[a-z]+$/.test(specifier)) {
      const base = new URL(specifier, context.parentURL)
      for (const extension of ['.tsx', '.ts']) if (existsSync(fileURLToPath(base) + extension)) return { shortCircuit: true, url: base.href + extension }
    }
    return next(specifier, context)
  },
  load(url, context, next) {
    if (!url.endsWith('.tsx') || !url.startsWith(root.href)) return next(url, context)
    return transpileTsx(url)
  },
})

const { RecapChart } = await import('../../components/RecapChart.tsx')
const { trendDetails } = await import('../../components/recap/RecapCommunity.tsx')

const A = '20000000-0000-4000-8000-00000000000a'
const B = '20000000-0000-4000-8000-00000000000b'
const C = '20000000-0000-4000-8000-00000000000c'
const entry = (key, displayName, username, extra = {}) => ({ key, displayName, username, userId: key.startsWith('legacy:') ? null : key, avatarUrl: null, historical: key.startsWith('legacy:'), totalShows: 3, mostActiveMonthCount: 1, rank: 1, ...extra })

test('two members with the same name are told apart by username; a distinct name gets nothing', () => {
  const board = [entry(A, 'Sam Rivera', 'samr'), entry(B, 'sam  rivera', 'sam_r'), entry(C, 'Jo Park', 'jopark')]
  const details = trendDetails([A, B, C], board)
  assert.deepEqual(Object.fromEntries(details), { [A]: '@samr', [B]: '@sam_r' }, 'case and spacing do not make two names different')
  assert.equal(details.has(C), false, 'no redundant username for a name that is there once')
})

test('only the members in the chart are compared, and an unclaimed name from before accounts says so', () => {
  const board = [entry(A, 'Sam Rivera', 'samr'), entry(B, 'Sam Rivera', 'sam_r'), entry('legacy:Sam Rivera', 'Sam Rivera', null)]
  assert.equal(trendDetails([A], board).size, 0, 'the namesake is not in the chart, so the name is distinct there')
  assert.deepEqual(Object.fromEntries(trendDetails([A, 'legacy:Sam Rivera'], board)), { [A]: '@samr', 'legacy:Sam Rivera': 'no account' })
})

test('the chart shows the username beside the name in its member choices and its table, and nothing private', () => {
  const series = (name, displayName, detail) => ({ name, displayName, detail, monthlyCounts: [1, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0], color: '#123456' })
  const html = renderToStaticMarkup(createElement(RecapChart, { year: 2026, data: [series(A, 'Sam Rivera', '@samr'), series(B, 'Sam Rivera', '@sam_r'), series(C, 'Jo Park')] }))
  const chips = [...html.matchAll(/<button[^>]*aria-pressed[^>]*>([\s\S]*?)<\/button>/g)].map((match) => match[1].replace(/<[^>]+>/g, ''))
  assert.deepEqual(chips.slice(0, 3), ['Sam Rivera@samr', 'Sam Rivera@sam_r', 'Jo Park'])
  assert.match(html, /<th scope="row">[\s\S]*?Sam Rivera<span class="font-normal"> @samr<\/span><\/th>/)
  assert.doesNotMatch(html, /@[a-z0-9._-]+\.[a-z]{2,}/i, 'no email address')
})

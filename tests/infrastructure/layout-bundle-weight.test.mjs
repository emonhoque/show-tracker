// FC-048 (QA-018): the client components every page loads through the root layout stay light. zod (about 32 KB gzip)
// reached every page because the navigation's search box imported two numbers from a module that validates with zod.
// This walks the layout's client imports (value imports only; server actions are references, not code) and fails if
// zod, or another library kept off the everyday pages, becomes reachable again.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../..', import.meta.url))
// The menus and dialogs come after the page has loaded (lib/load-later.ts).
const HEAVY = ['zod', 'recharts', 'date-fns', '@radix-ui/react-dropdown-menu', '@radix-ui/react-dialog']

function resolve(specifier, from) {
  const base = specifier.startsWith('@/') ? path.join(root, specifier.slice(2))
    : specifier.startsWith('.') ? path.resolve(path.dirname(from), specifier) : null
  if (!base) return null
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts'), path.join(base, 'index.tsx')]) {
    if (existsSync(candidate) && /\.(ts|tsx)$/.test(candidate)) return candidate
  }
  return null
}

/** Value imports and re-exports of a module (`import type` and `export type` are erased). */
function valueImports(source) {
  const found = []
  const pattern = /^\s*(import|export)\s+(?!type\b)([^'";]*?\bfrom\s+)?['"]([^'"]+)['"]/gm
  for (const match of source.matchAll(pattern)) {
    if (match[1] === 'export' && !match[2]) continue
    found.push(match[3])
  }
  return found
}

function reachable(entries) {
  const seen = new Map()
  const queue = entries.map((entry) => [path.join(root, entry), entry])
  while (queue.length) {
    const [file, via] = queue.shift()
    if (seen.has(file)) continue
    seen.set(file, via)
    const source = readFileSync(file, 'utf8')
    if (/^\s*['"]use server['"]/.test(source)) continue
    for (const specifier of valueImports(source)) {
      const target = resolve(specifier, file)
      if (target) queue.push([target, path.relative(root, file)])
      else if (HEAVY.includes(specifier)) seen.set(`package:${specifier}`, path.relative(root, file))
    }
  }
  return seen
}

test('the root layout\'s client components do not bring zod, charts, menus or dialogs to every page', () => {
  const layout = readFileSync(path.join(root, 'app/layout.tsx'), 'utf8')
  const clientEntries = valueImports(layout)
    .map((specifier) => resolve(specifier, path.join(root, 'app/layout.tsx')))
    .filter((file) => file && /^\s*['"]use client['"]/.test(readFileSync(file, 'utf8')))
    .map((file) => path.relative(root, file))
  assert.ok(clientEntries.some((file) => file.replaceAll('\\', '/') === 'components/AppNavigation.tsx'), 'the navigation is a client entry')
  const graph = reachable(clientEntries)
  const heavy = HEAVY.filter((name) => graph.has(`package:${name}`)).map((name) => `${name} via ${graph.get(`package:${name}`)}`)
  assert.deepEqual(heavy, [])
})

test('signing in, joining, Settings, the concert day and the offline page check their fields without zod', () => {
  for (const entry of ['app/auth/AuthForm.tsx', 'app/auth/EnterCode.tsx', 'app/auth/setup-profile/ProfileForm.tsx', 'app/auth/username/UsernameForm.tsx',
    'components/settings/SettingsWorkspace.tsx', 'components/companion/ConcertDay.tsx', 'components/companion/FestivalMode.tsx', 'components/offline/OfflineShell.tsx']) {
    assert.equal(reachable([entry]).get('package:zod'), undefined, entry)
  }
})

test('the search box takes its limits from the import-free module; the route keeps validating with zod', () => {
  const limits = readFileSync(path.join(root, 'lib/global-search-limits.ts'), 'utf8')
  assert.doesNotMatch(limits, /^\s*import\b/m)
  const box = readFileSync(path.join(root, 'components/GlobalSearch.tsx'), 'utf8')
  assert.match(box, /import type \{[^}]*\} from '@\/lib\/global-search'/)
  assert.doesNotMatch(box, /import \{[^}]*\} from '@\/lib\/global-search'/)
  const shared = readFileSync(path.join(root, 'lib/global-search.ts'), 'utf8')
  assert.match(shared, /globalSearchQuery = z\.string\(\)\.trim\(\)\.min\(SEARCH_MIN\)\.max\(SEARCH_MAX\)/)
})

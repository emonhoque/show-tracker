import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

const repoRoot = new URL('../../../', import.meta.url)
const sourceRoots = ['app/', 'components/', 'content/', 'lib/']
  .map(path => new URL(path, repoRoot).href)

// Resolve what the bundler resolves in application sources: the `@/` alias for the repository root
// and extensionless relative imports of .ts files. Specifiers that already resolve are untouched.
function findTypeScript(base) {
  const path = fileURLToPath(base)
  for (const candidate of [`${path}.ts`, `${path}/index.ts`]) {
    if (existsSync(candidate)) return pathToFileURL(candidate).href
  }
  return null
}

// A read-only route starts its reads beside the session check (lib/supabase/member-get.ts, tested in tests/auth/member-get.test.mjs).
// The suites replace the session itself, so here the wrapper asks whatever session the suite provides, and then runs the handler.
const MEMBER_GET = 'data:text/javascript,' + encodeURIComponent(`
  import { getAuthenticatedUser } from '@/lib/supabase/server'
  export const memberGet = (handler) => async (request, context) => {
    const { supabase, user } = await getAuthenticatedUser()
    return user ? handler({ supabase, user }, request, context) : Response.json({ error: 'Unauthorized' }, { status: 401, headers: { 'Cache-Control': 'private, no-store' } })
  }`)

// A feature's route first asks whether the feature is on (lib/feature-gate.server.ts, tested in tests/administration/feature-switches.test.mjs together with
// which route belongs to what). The suites test what the route does while it is.
const FEATURE_GATE = 'data:text/javascript,' + encodeURIComponent('export const whileOn = (_feature, handler) => handler; export const featureRefusal = async () => null')

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@/lib/supabase/member-get') return { url: MEMBER_GET, shortCircuit: true }
    if (specifier === '@/lib/feature-gate.server') return { url: FEATURE_GATE, shortCircuit: true }
    // Next's own file, whose extension only the bundler leaves out. Outside a request its cookies() throws.
    if (specifier === 'next/headers') return nextResolve('next/headers.js', context)
    const fromApp = context.parentURL && sourceRoots.some(root => context.parentURL.startsWith(root))
    if (fromApp && specifier.startsWith('@/')) {
      const base = new URL(specifier.slice(2), repoRoot)
      const url = existsSync(fileURLToPath(base)) ? base.href : findTypeScript(base)
      if (url) return { url, shortCircuit: true }
    } else if (fromApp && specifier.startsWith('.') && !/\.[cm]?[jt]sx?$|\.json$|\.css$/.test(specifier)) {
      const url = findTypeScript(new URL(specifier, context.parentURL))
      if (url) return { url, shortCircuit: true }
    }
    return nextResolve(specifier, context)
  },
  // These application sources use ESM. Tell Node's native type stripper the
  // format for raw test imports, without changing the package or TSX loaders.
  load(url, context, nextLoad) {
    if (sourceRoots.some(root => url.startsWith(root))) {
      // Node-rendered tests exercise component behavior. Next bundles the styles.
      if (url.endsWith('.css')) return { shortCircuit: true, format: 'module', source: '' }
      // The bundler needs no import attribute for JSON, Node does.
      if (url.endsWith('.json')) return { shortCircuit: true, format: 'module', source: `export default ${readFileSync(fileURLToPath(url), 'utf8')}` }
      if (!context.format && url.endsWith('.ts')) {
        return nextLoad(url, { ...context, format: 'module-typescript' })
      }
    }
    return nextLoad(url, context)
  },
})

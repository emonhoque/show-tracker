// Lets a script import the application's own server modules: the `@/` alias and extensionless relative imports, as the bundler resolves them.
// `server-only` is a marker of the bundler; here it is empty.
import { existsSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'

const root = new URL('../../', import.meta.url)
const own = new URL('lib/', root).href
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'server-only') return { url: 'data:text/javascript,', shortCircuit: true }
    if (context.parentURL?.startsWith(own) && (specifier.startsWith('@/') || specifier.startsWith('.'))) {
      const base = specifier.startsWith('@/') ? new URL(specifier.slice(2), root) : new URL(specifier, context.parentURL)
      const found = [base.href, `${base.href}.ts`, `${base.href}/index.ts`].find((url) => /\.\w+$/.test(url) && existsSync(fileURLToPath(url)))
      if (found) return { url: found, shortCircuit: true }
    }
    return next(specifier, context)
  },
  load: (url, context, next) => next(url, url.startsWith(own) && url.endsWith('.ts') ? { ...context, format: 'module-typescript' } : context),
})

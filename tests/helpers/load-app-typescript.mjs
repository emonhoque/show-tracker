import { registerHooks } from 'node:module'

const sourceRoots = ['app/', 'components/', 'lib/']
  .map(path => new URL(`../../${path}`, import.meta.url).href)

// These application sources use ESM. Tell Node's native type stripper the
// format for raw test imports, without changing the package or TSX loaders.
registerHooks({
  load(url, context, nextLoad) {
    if (!context.format && url.endsWith('.ts') && sourceRoots.some(root => url.startsWith(root))) {
      return nextLoad(url, { ...context, format: 'module-typescript' })
    }
    return nextLoad(url, context)
  },
})

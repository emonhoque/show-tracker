// Sends a request the way a deployment does: the root proxy (the real session check, here with no session cookie)
// first, and the route handler only if the proxy lets the request through. Nothing in the boundary is stubbed.
import { registerHooks } from 'node:module'
import './load-app-typescript.mjs'

const proxyFile = new URL('../../../proxy.ts', import.meta.url).href

registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL === proxyFile && specifier === '@/lib/supabase/proxy') {
      return { shortCircuit: true, url: new URL('lib/supabase/proxy.ts', proxyFile).href }
    }
    return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
  load(url, context, next) {
    return next(url, url === proxyFile ? { ...context, format: 'module-typescript' } : context)
  },
})

const { proxy, config } = await import(proxyFile)
const matcher = new RegExp(`^${config.matcher[0]}$`)
const publicEnv = {
  NEXT_PUBLIC_SUPABASE_URL: 'http://localhost:54321',
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixturefixturefixture',
}

/** `handlers` is the route module: a method it does not export answers 405, as the framework does. */
export async function throughBoundary(handlers, request) {
  const saved = Object.keys(publicEnv).map((name) => [name, process.env[name]])
  Object.assign(process.env, publicEnv)
  try {
    if (matcher.test(request.nextUrl.pathname)) {
      const gate = await proxy(request)
      if (gate.headers.get('x-middleware-next') !== '1') return gate
    }
    const handler = handlers[request.method]
    return handler ? await handler(request) : new Response(null, { status: 405 })
  } finally {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
}

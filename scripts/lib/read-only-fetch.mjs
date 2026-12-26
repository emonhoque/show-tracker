/** `fetch` that lets through nothing that could write: plain reads, and the named database functions, which must be declared stable. */
export function readOnlyFetch(real, functions = []) {
  const allowed = new Set(functions.map((name) => `/rest/v1/rpc/${name}`))
  return (input, init) => {
    const method = (init?.method ?? input?.method ?? 'GET').toUpperCase(), { pathname } = new URL(input?.url ?? String(input))
    if (method !== 'GET' && method !== 'HEAD' && !(method === 'POST' && allowed.has(pathname))) return Promise.reject(new Error(`Refused: this script only reads (${method} ${pathname})`))
    return real(input, init)
  }
}

// Loaded with `--import` into a process started by scripts/blob-standin.mjs (DR-341). It answers that process's reads of
// the trusted Blob host from the local stand-in: `fetch` (/api/image-proxy) and `https.request` (the next/image optimizer,
// which does not use fetch). Nothing else is redirected, and without BLOB_STANDIN_ORIGIN nothing changes at all.
import http from 'node:http'
import https from 'node:https'
import { syncBuiltinESMExports } from 'node:module'
import { TRUSTED_BLOB_STORE_IDS, blobHostForStore } from '../lib/blob-store.ts'

const host = blobHostForStore(TRUSTED_BLOB_STORE_IDS[0])

/** The stand-in address for a request to the store host, or null for every other request. */
export function standinUrl(input, origin) {
  const url = URL.parse(input instanceof Request ? input.url : String(input))
  return url && url.protocol === 'https:' && url.hostname === host ? new URL(`/objects${url.pathname}`, origin) : null
}

export function installRedirect(origin) {
  const fetchElsewhere = globalThis.fetch
  globalThis.fetch = (input, init) => {
    const local = standinUrl(input, origin)
    return fetchElsewhere(local ?? input, init)
  }

  const requestElsewhere = https.request
  https.request = function request(input, options, callback) {
    const local = input instanceof URL ? standinUrl(input, origin) : null
    // The caller's agent and pinned address belong to the https host, so neither is passed to the loopback request.
    if (local) return http.request(local, { headers: options?.headers, signal: options?.signal }, callback)
    return requestElsewhere.call(this, input, options, callback)
  }
  syncBuiltinESMExports()

  return () => {
    globalThis.fetch = fetchElsewhere
    https.request = requestElsewhere
    syncBuiltinESMExports()
  }
}

if (process.env.BLOB_STANDIN_ORIGIN) installRedirect(process.env.BLOB_STANDIN_ORIGIN)

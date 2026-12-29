// A signed-in member without a browser: the session @supabase/ssr would keep in cookies, and requests timed and counted on the wire.
// The server measurements need no Chromium, so they run on any computer that has the stack.
import { createServerClient } from '@supabase/ssr'
import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import path from 'node:path'
import zlib from 'node:zlib'
import { APP, PROXY, bench } from './lib.mjs'
import { DIR } from './stack.mjs'

const agents = { 'http:': new http.Agent({ keepAlive: true, maxSockets: 32 }), 'https:': new https.Agent({ keepAlive: true, maxSockets: 32 }) }

/** One GET: `first` is the first byte of the answer, `ms` its end, `wire` the bytes that travelled (compressed), `bytes` what they unpack to. */
export function get(url, headers = {}) {
  const target = new URL(url)
  return new Promise((resolve, reject) => {
    const started = performance.now()
    const request = (target.protocol === 'https:' ? https : http).get(target, { agent: agents[target.protocol], headers: { 'accept-encoding': 'gzip, br', 'user-agent': 'show-tracker-perf Mobile', ...headers } }, (answer) => {
      let first = null
      const chunks = []
      answer.on('data', (chunk) => { first ??= performance.now() - started; chunks.push(chunk) })
      answer.on('end', () => {
        const ms = performance.now() - started
        const raw = Buffer.concat(chunks)
        const kind = answer.headers['content-encoding']
        const body = kind === 'br' ? zlib.brotliDecompressSync(raw) : kind === 'gzip' ? zlib.gunzipSync(raw) : raw
        resolve({ status: answer.statusCode, first: first ?? ms, ms, wire: raw.length, bytes: body.length, text: () => body.toString('utf8'), location: answer.headers.location })
      })
      answer.on('error', reject)
    })
    request.on('error', reject)
  })
}

/** Signs the bench member in at the throwaway stack. The cookies are never written anywhere. */
export async function httpSession(member) {
  const jar = new Map()
  const publishableKey = /^export NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY='(.*)'$/m.exec(fs.readFileSync(path.join(DIR, 'app.env'), 'utf8'))[1]
  const client = createServerClient(PROXY, publishableKey, { cookies: { getAll: () => [...jar].map(([name, value]) => ({ name, value })), setAll: (list) => list.forEach(({ name, value }) => (value ? jar.set(name, value) : jar.delete(name))) } })
  const { error } = await client.auth.signInWithPassword({ email: `${member}@example.test`, password: bench.password })
  if (error) throw new Error(`sign-in of ${member}: ${error.message}`)
  const cookie = () => [...jar].map(([name, value]) => `${name}=${value}`).join('; ')
  return { get: (address, headers) => get(APP + address, { cookie: cookie(), ...headers }) }
}

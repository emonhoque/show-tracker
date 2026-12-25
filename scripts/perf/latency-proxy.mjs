// A counting proxy in front of the throwaway stack of scripts/perf/stack.mjs. It adds the round trip of a hosted database to every request,
// so that what a page waits for locally has the shape of what it waits for on Vercel, and it records every Supabase call.
//
//   node scripts/perf/latency-proxy.mjs [delayMs]
//
// The default, 40 ms, plus the few milliseconds the local database needs, is a member's read on production as the gateway log had it on
// 2026-12-23: 46 ms median, 30 of them network and gateway (functions and database both in us-east-1). Hosted development is in us-west-2:
// use 130 to see what a Preview feels like.
// Each call is attributed to the member whose session it carries, or whose id it names, so that several measurements can run side by side. GET /__dump?member=<id> returns and clears that member's record; GET /__delay?ms=0 changes the delay.
// GET /__refuse?count=3 answers the next three sign-in renewals with the 409 hosted Auth gives when too many wait for one session (refresh.mjs).
import http from 'node:http'
import { API, PROXY_PORT } from './stack.mjs'

const origin = new URL(API)
const agent = new http.Agent({ keepAlive: true, maxSockets: 64 })
let delay = Number(process.argv[2] ?? 40)
let rows = []
let refuse = 0

const kindOf = (path) => {
  if (path.startsWith('/auth/v1/user')) return 'auth:getUser'
  if (path.startsWith('/auth/v1/')) return 'auth:' + path.slice(9).split('?')[0]
  if (path.startsWith('/rest/v1/rpc/')) return 'rpc:' + path.slice(13).split('?')[0]
  if (path.startsWith('/rest/v1/')) return path.slice(9).split('?')[0]
  return 'other'
}

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://local')
  if (url.pathname === '/__dump') {
    const member = url.searchParams.get('member')
    const out = member ? rows.filter((row) => row.of.includes(member)) : rows
    rows = member ? rows.filter((row) => !row.of.includes(member)) : []
    res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(out)); return }
  if (url.pathname === '/__delay') { delay = Number(url.searchParams.get('ms')); res.end(String(delay)); return }
  if (url.pathname === '/__refuse') { refuse = Number(url.searchParams.get('count')); res.end(String(refuse)); return }
  if (refuse > 0 && url.pathname === '/auth/v1/token' && url.searchParams.get('grant_type') === 'refresh_token') {
    refuse--
    req.resume()
    setTimeout(() => { res.writeHead(409, { 'content-type': 'application/json', 'x-supabase-api-version': '2024-01-01' }); res.end(JSON.stringify({ code: 'conflict', message: 'Too many concurrent token refresh requests on the same session or refresh token' })) }, delay)
    return
  }
  const started = performance.now()
  const chunks = []
  req.on('data', (chunk) => chunks.push(chunk))
  req.on('end', () => setTimeout(() => {
    const sent = performance.now()
    const up = http.request({ agent, hostname: origin.hostname, port: origin.port, path: req.url, method: req.method, headers: { ...req.headers, host: origin.host } }, (answer) => {
      const body = []
      answer.on('data', (chunk) => body.push(chunk))
      answer.on('end', () => {
        const bytes = Buffer.concat(body)
        res.writeHead(answer.statusCode ?? 502, answer.headers)
        res.end(bytes)
        // `db` is the time of the database and PostgREST alone, without the added round trip.
        const token = /^Bearer (ey[^.]+)\.([^.]+)\./.exec(req.headers.authorization ?? '')
        const of = token ? JSON.parse(Buffer.from(token[2], 'base64url').toString()).sub ?? '' : `${req.url} ${Buffer.concat(chunks).toString().slice(0, 4000)}`
        rows.push({ of, kind: kindOf(req.url), at: Math.round(started), end: Math.round(performance.now()), db: Math.round((performance.now() - sent) * 10) / 10, status: answer.statusCode, bytes: bytes.length,
          query: decodeURIComponent(url.search).slice(1, 400) })
      })
    })
    up.on('error', () => { res.writeHead(502); res.end() })
    up.end(Buffer.concat(chunks))
  }, delay))
}).listen(PROXY_PORT, '127.0.0.1', () => console.log(`proxy ${PROXY_PORT} -> ${API}, ${delay} ms`))

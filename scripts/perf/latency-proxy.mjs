// A counting proxy in front of the throwaway stack of scripts/perf/stack.mjs. It adds the round trip of a hosted database to every request,
// so that what a page waits for locally has the shape of what it waits for on Vercel, and it records every Supabase call.
//
//   node scripts/perf/latency-proxy.mjs [delayMs]
//
// The default, 70 ms, plus the few milliseconds the local database needs, is the median production round trip read from Vercel on
// 2026-12-23 (84 ms, p95 362 ms). GET /__dump returns and clears the record; GET /__delay?ms=0 changes the delay.
import http from 'node:http'
import { API, PROXY_PORT } from './stack.mjs'

const origin = new URL(API)
const agent = new http.Agent({ keepAlive: true, maxSockets: 64 })
let delay = Number(process.argv[2] ?? 70)
let rows = []

const kindOf = (path) => {
  if (path.startsWith('/auth/v1/user')) return 'auth:getUser'
  if (path.startsWith('/auth/v1/')) return 'auth:' + path.slice(9).split('?')[0]
  if (path.startsWith('/rest/v1/rpc/')) return 'rpc:' + path.slice(13).split('?')[0]
  if (path.startsWith('/rest/v1/')) return path.slice(9).split('?')[0]
  return 'other'
}

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://local')
  if (url.pathname === '/__dump') { const out = rows; rows = []; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(out)); return }
  if (url.pathname === '/__delay') { delay = Number(url.searchParams.get('ms')); res.end(String(delay)); return }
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
        rows.push({ kind: kindOf(req.url), at: Math.round(started), end: Math.round(performance.now()), db: Math.round((performance.now() - sent) * 10) / 10, status: answer.statusCode, bytes: bytes.length,
          query: decodeURIComponent(url.search).slice(1, 400) })
      })
    })
    up.on('error', () => { res.writeHead(502); res.end() })
    up.end(Buffer.concat(chunks))
  }, delay))
}).listen(PROXY_PORT, '127.0.0.1', () => console.log(`proxy ${PROXY_PORT} -> ${API}, ${delay} ms`))

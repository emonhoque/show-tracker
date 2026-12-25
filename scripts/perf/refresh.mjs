// What happens when a sign-in has expired and the app asks for many things at once: is anybody signed out?
//
//   node scripts/perf/refresh.mjs [parallel=12] [rounds=5] [member=small]
//
// Each round takes a real sign-in, marks it as expired in the cookie (the refresh token stays good), and sends the requests together, as a
// phone does that comes back after an hour. A reply that deletes the sign-in cookies, or answers 401 or the sign-in page, is a member
// signed out. PERF_REFUSE=<n> (latency-proxy) makes Auth refuse the first n renewals with the 409 it gives when too many run at once.
import { APP, PROXY, browser, signedIn } from './lib.mjs'

const [parallel = 12, rounds = 5, member = 'small'] = process.argv.slice(2)
const PATHS = ['/', '/api/shows/upcoming', '/api/shows/past', '/api/notifications', '/shows', '/api/profile', '/api/goals', '/profile', '/api/releases', '/music', '/api/venues', '/api/achievements']
const instance = await browser()
let lost = 0, refused = 0
for (let round = 0; round < rounds; round++) {
  const context = await signedIn(instance, member)
  const cookies = await context.cookies(APP)
  await context.close()
  const parts = cookies.filter((c) => /auth-token(\.\d+)?$/.test(c.name)).sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))
  const name = parts[0].name.replace(/\.\d+$/, '')
  const session = JSON.parse(Buffer.from(parts.map((c) => decodeURIComponent(c.value)).join('').replace(/^base64-/, ''), 'base64url').toString())
  const value = `base64-${Buffer.from(JSON.stringify({ ...session, expires_at: Math.floor(Date.now() / 1000) - 60 })).toString('base64url')}`
  const chunks = value.length <= 3180 ? [[name, value]] : Array.from({ length: Math.ceil(value.length / 3180) }, (_, i) => [`${name}.${i}`, value.slice(i * 3180, (i + 1) * 3180)])
  const cookie = [...cookies.filter((c) => !parts.includes(c)).map((c) => [c.name, c.value]), ...chunks].map(([k, v]) => `${k}=${v}`).join('; ')
  if (process.env.PERF_REFUSE) await fetch(`${PROXY}/__refuse?count=${process.env.PERF_REFUSE}`)
  const started = performance.now()
  const replies = await Promise.all(Array.from({ length: Number(parallel) }, async (_, i) => {
    const reply = await fetch(APP + PATHS[i % PATHS.length], { headers: { cookie }, redirect: 'manual' })
    await reply.text()
    const set = reply.headers.getSetCookie().filter((line) => line.startsWith(name))
    return { status: reply.status, deleted: set.some((line) => /max-age=0/i.test(line) && /=;/.test(line)) && !set.some((line) => /=base64-/.test(line)), login: (reply.headers.get('location') ?? '').includes('/auth/login') }
  }))
  const bad = replies.filter((r) => r.status === 401 || r.login).length, deleted = replies.filter((r) => r.deleted).length
  if (bad || deleted) lost++
  refused += bad
  console.log(`round ${round + 1}: ${replies.map((r) => r.status).join(' ')}  refused ${bad}  deleting the sign-in ${deleted}  ${Math.round(performance.now() - started)} ms`)
}
await instance.close()
console.log(`${lost} of ${rounds} rounds lost a sign-in; ${refused} requests refused`)
process.exit(lost ? 1 : 0)

// Demo Mode end-to-end verification (TD-01b). Drives a running demo (default http://localhost:3311) with real browsers:
// sign-in for both roles, writes through the application's own API routes, persistence across reloads and role
// switches, isolation between independent visitors, tampered and revoked cookies, reset, refused operations and direct
// API probes. Exits non-zero on any failed check. Optional --shots <dir> saves screenshots of the main screens.
// Optional --second <base> names another server process of the same build (another port): one visit then alternates
// between the two, proving that no visitor state lives in a process (as on Vercel, where requests reach any instance).
//
// Requires Playwright Core and a Chromium build, which are not project dependencies:
//   DEMO_PLAYWRIGHT=file:///…/playwright-core/index.mjs  CHROMIUM_PATH=…/chrome.exe  node demo/verify.mjs [base] [--shots dir]
// Loopback addresses only: the script refuses any other target.
import { mkdirSync } from 'node:fs'

const args = process.argv.slice(2)
const shotsAt = args.indexOf('--shots')
const shots = shotsAt !== -1 ? args.splice(shotsAt, 2)[1] : null
const secondAt = args.indexOf('--second')
const second = secondAt !== -1 ? args.splice(secondAt, 2)[1].replace(/\/$/, '') : null
const base = (args[0] ?? 'http://localhost:3311').replace(/\/$/, '')
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) throw new Error('verify.mjs only targets a local demo (http://localhost or 127.0.0.1)')
if (second && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(second)) throw new Error('--second must also be a local demo')
if (shots) mkdirSync(shots, { recursive: true })

const { chromium } = await import(process.env.DEMO_PLAYWRIGHT ?? 'playwright-core')
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })

let failures = 0
const check = (ok, label, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${!ok && detail ? ` :: ${detail}` : ''}`)
  if (!ok) failures++
}

async function visitor(role, viewport = { width: 1280, height: 900 }) {
  const context = await browser.newContext({ viewport })
  const page = await context.newPage()
  page.on('dialog', (d) => d.accept().catch(() => {}))
  await signIn(page, role)
  return { context, page }
}

async function signIn(page, role) {
  await page.goto(`${base}/auth/login`)
  await page.getByRole('button', { name: role === 'admin' ? /Continue as an administrator/ : /Continue as a member/ }).click()
  await page.waitForURL((u) => !u.pathname.startsWith('/auth'), { timeout: 60000 })
}

async function signOut(page) {
  await page.goto(`${base}/profile/settings/account`)
  await page.getByRole('button', { name: 'Sign out' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Sign out' }).click() // FT-0354: signing out asks first
  await page.waitForURL((u) => u.pathname === '/auth/login', { timeout: 60000 })
}

/** A same-origin API call from the page (the visitor's own cookies), as the application makes it. */
const api = (page, path, init = {}) => page.evaluate(async ({ path, init }) => {
  const response = await fetch(path, { ...init, headers: { 'Content-Type': 'application/json', ...(init.headers ?? {}) } })
  let body = null
  try { body = await response.json() } catch { /* not JSON */ }
  return { status: response.status, body }
}, { path, init })

const shot = async (page, name) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }) }
/** Whether the application's introduction opened at its first step (D-02). */
const welcomeOpens = (page, timeout = 30000) => page.getByRole('dialog').getByRole('heading', { name: 'Say Going, and Home builds around it' }).waitFor({ state: 'visible', timeout }).then(() => true, () => false)
const htmlTheme = async (page) => [await page.locator('html').getAttribute('data-color-theme'), await page.locator('html').getAttribute('data-appearance')]
const going = (rsvps, username) => (rsvps.body?.going ?? []).some((m) => m.username === username)

// --- Visitor A: member ---------------------------------------------------------------------------------------------
const a = await visitor('member')
check(new URL(a.page.url()).pathname === '/', 'member sign-in lands on Home')
check(await a.page.locator('header').getByText('Demo', { exact: true }).isVisible(), 'the Demo indicator is shown')
check(await welcomeOpens(a.page), 'a first visit opens the welcome')
await shot(a.page, 'member-intro-appearance')
const firstLook = await api(a.page, '/api/profile/preferences')
check(firstLook.body?.theme_id === null, 'the demo member starts without a chosen theme', JSON.stringify(firstLook))
await a.page.keyboard.press('Escape')
await shot(a.page, 'member-home')

const upcoming = (await api(a.page, '/api/shows/upcoming')).body ?? []
const target = upcoming.find((s) => s.title === 'Mira Solenne') ?? upcoming.at(-1)
check(Boolean(target), 'upcoming shows load', JSON.stringify(upcoming).slice(0, 200))
const before = await api(a.page, `/api/rsvps/${target.id}`)
check(!going(before, 'jordan'), 'baseline: Jordan is not going to the chosen show')

const rsvp = await api(a.page, '/api/rsvp', { method: 'POST', body: JSON.stringify({ show_id: target.id, status: 'going' }) })
check(rsvp.status === 200, 'RSVP going is saved', JSON.stringify(rsvp))
// As the application saves them: every change of a show's expenses in one request, which names what was there.
const addExpense = async (item) => {
  const there = (await api(a.page, `/api/shows/${target.id}/costs`)).body ?? []
  return api(a.page, `/api/shows/${target.id}/costs`, { method: 'PUT', body: JSON.stringify({ expected: there.map(({ id, updated_at }) => ({ id, updated_at })), inserts: [item] }) })
}
const cost = await addExpense({ category: 'food_drink', amount_minor: 1234, note: 'verify.mjs' })
check(cost.status === 200, 'an expense is saved', JSON.stringify(cost))
const ticket = await api(a.page, `/api/shows/${target.id}/ticket`, { method: 'PUT', body: JSON.stringify({ status: 'secured', providerOverride: null, accessMethod: null }) })
check(ticket.status === 200, 'ticket status is saved', JSON.stringify(ticket))
const theme = await api(a.page, '/api/profile/preferences', { method: 'PATCH', body: JSON.stringify({ theme_id: 'lemonade', appearance_mode: 'light' }) })
check(theme.status === 200, 'appearance is saved', JSON.stringify(theme))

await a.page.reload()
const afterReload = await api(a.page, `/api/rsvps/${target.id}`)
check(going(afterReload, 'jordan'), 'the RSVP survives a reload')
const costs = await api(a.page, `/api/shows/${target.id}/costs`)
check(JSON.stringify(costs.body).includes('verify.mjs'), 'the expense survives a reload', JSON.stringify(costs).slice(0, 200))

// Another process: the same visit continues there, and a change made there comes back here.
if (second) {
  await a.page.goto(`${second}/`)
  check(going(await api(a.page, `/api/rsvps/${target.id}`), 'jordan'), 'a second server process sees the visitor\'s RSVP')
  const there = await addExpense({ category: 'parking', amount_minor: 900, note: 'second process' })
  check(there.status === 200, 'the second process saves an expense', JSON.stringify(there).slice(0, 200))
  await a.page.goto(`${base}/`)
  const back = await api(a.page, `/api/shows/${target.id}/costs`)
  check(JSON.stringify(back.body).includes('second process') && JSON.stringify(back.body).includes('verify.mjs'), 'the first process sees both expenses', JSON.stringify(back).slice(0, 300))
}

// Not going also deletes the visitor's own ticket status (set_my_rsvp), a row keyed by two columns. The next request must
// replay that delete; when it could not, the whole visit fell back to the baseline (the RSVP and everything else).
const notGoing = await api(a.page, '/api/rsvp', { method: 'POST', body: JSON.stringify({ show_id: target.id, status: 'not_going' }) })
check(notGoing.status === 200, 'RSVP Not going is saved', JSON.stringify(notGoing))
await a.page.goto(`${second ?? base}/`)
const notGoingAfter = await api(a.page, `/api/rsvps/${target.id}`)
check((notGoingAfter.body?.not_going ?? []).some((m) => m.username === 'jordan'), 'Not going survives the next request', JSON.stringify(notGoingAfter).slice(0, 300))
check(JSON.stringify((await api(a.page, `/api/shows/${target.id}/costs`)).body).includes('verify.mjs'), 'the rest of the visit survives Not going')
await a.page.goto(`${base}/`)
const goingAgain = await api(a.page, '/api/rsvp', { method: 'POST', body: JSON.stringify({ show_id: target.id, status: 'going' }) })
const jordanAgain = (await api(a.page, `/api/rsvps/${target.id}`)).body?.going?.find((m) => m.username === 'jordan')
check(goingAgain.status === 200 && jordanAgain && !jordanAgain.ticketStatus, 'Going again is saved, with the ticket status Not going cleared', JSON.stringify(jordanAgain))

// Member may not change shared records it does not own: the database refuses (RLS), not only the interface.
const venues = await api(a.page, '/api/venues?q=Harbor')
const venueId = venues.body?.venues?.[0]?.id
check(Boolean(venueId), 'venue search works', JSON.stringify(venues).slice(0, 200))
// Members may edit venues (production RLS venues_update_members); deleting one is for administrators only.
const memberDelete = venueId ? await api(a.page, `/api/venues/${venueId}`, { method: 'DELETE' }) : { status: 0 }
check([401, 403, 404].includes(memberDelete.status), 'a member cannot delete a venue', JSON.stringify(memberDelete))
check(Boolean((await api(a.page, '/api/venues?q=Harbor')).body?.venues?.length), 'the venue is still there after the refused delete')
const memberAudit = await api(a.page, '/api/audit/admin')
check(memberAudit.status === 403 || memberAudit.status === 401, 'a member cannot read the audit log', String(memberAudit.status))

// Refused operations.
// Asked from outside the page: a page that is told 401 takes its session for over and leaves (lib/member-session.ts).
const cron = (await a.page.request.get(`${base}/api/cron/apple-music-releases`, { headers: { Authorization: 'Bearer anything' } })).status()
check(cron === 401 || cron === 403, 'scheduled jobs are refused', String(cron))
const proxy = await api(a.page, '/api/image-proxy?url=https%3A%2F%2Fi.scdn.co%2Fimage%2Fx')
check(proxy.status === 403 && proxy.body?.demo === true, 'the image proxy refuses outside images in the demo', JSON.stringify(proxy))
const ownPoster = await a.page.evaluate(async () => { const r = await fetch('/api/image-proxy?url=%2Fdemo-art%2Fposters%2Fp01.webp'); return [r.status, r.headers.get('content-type'), new URL(r.url).pathname] })
check(ownPoster[0] === 200 && ownPoster[1] === 'image/webp' && ownPoster[2] === '/demo-art/posters/p01.webp', 'the image proxy hands out the demo\'s own posters (Recap artwork)', JSON.stringify(ownPoster))
const sneaky = await api(a.page, '/api/image-proxy?url=%2Fdemo-art%2F..%2Fapi%2Fprofile')
check(sneaky.status === 403, 'the image proxy refuses any other local path', JSON.stringify(sneaky))
const upload = await a.page.evaluate(async () => (await fetch('/api/upload-poster', { method: 'POST', body: new FormData() })).status)
check(upload === 403, 'uploads are refused in the demo', String(upload))
const signup = await a.context.request.post(`${base}/auth/demo`, { form: { role: 'superuser' }, headers: { Origin: base } })
check(signup.status() === 400, 'an unknown demo role is refused', String(signup.status()))
const crossSite = await a.context.request.post(`${base}/auth/demo`, { form: { role: 'admin' }, headers: { Origin: 'https://evil.example' } })
check(crossSite.status() === 403, 'a cross-site demo sign-in is refused', String(crossSite.status()))

// --- Role switch: changes made as the member are visible to the administrator of the same visitor --------------------
const memberSession = (await a.context.cookies()).filter((c) => c.name.startsWith('sb-'))
await signOut(a.page)
await signIn(a.page, 'admin')
const asAdmin = await api(a.page, `/api/rsvps/${target.id}`)
check(going(asAdmin, 'jordan'), 'the administrator sees the member\'s RSVP (same visitor)')
const carried = await htmlTheme(a.page)
check(carried[0] === 'lemonade' && carried[1] === 'light', 'the visitor\'s appearance carries over to the administrator', JSON.stringify(carried))
check(!(await welcomeOpens(a.page, 4000)) && !(await a.page.getByRole('dialog').isVisible()), 'the introduction is not repeated after switching accounts')
const adminVenue = venueId ? await api(a.page, `/api/venues/${venueId}`, { method: 'PATCH', body: JSON.stringify({ address: '1 Verification Way' }) }) : { status: 0 }
check(adminVenue.status === 200, 'the administrator can edit a venue', JSON.stringify(adminVenue).slice(0, 200))
const audit = await api(a.page, '/api/audit/admin')
check(audit.status === 200, 'the administrator can read the audit log', String(audit.status))
await shot(a.page, 'admin-home')

// The member's session from before sign-out is revoked (generation bump), even when replayed.
const replay = await browser.newContext()
await replay.addCookies([...memberSession, ...(await a.context.cookies()).filter((c) => c.name.startsWith('st-demo-'))])
const replayed = await replay.request.get(`${base}/api/profile`)
check(replayed.status() === 401, 'a signed-out session cannot be replayed', String(replayed.status()))
await replay.close()

// And back: a change made as the administrator follows the visitor to the member.
const adminLook = await api(a.page, '/api/profile/preferences', { method: 'PATCH', body: JSON.stringify({ theme_id: 'prism', appearance_mode: 'dark' }) })
check(adminLook.status === 200, 'the administrator changes the appearance', JSON.stringify(adminLook))
await signOut(a.page)
await signIn(a.page, 'member')
const backLook = await htmlTheme(a.page)
check(backLook[0] === 'prism' && backLook[1] === 'dark', 'the appearance follows the visitor back to the member', JSON.stringify(backLook))
await a.page.reload()
check((await htmlTheme(a.page))[0] === 'prism', 'the appearance survives a reload')

// --- Visitor B: independent browser -------------------------------------------------------------------------------
const b = await visitor('member', { width: 390, height: 844 })
const bView = await api(b.page, `/api/rsvps/${target.id}`)
check(!going(bView, 'jordan'), 'another visitor does not see visitor A\'s RSVP')
const bCosts = await api(b.page, `/api/shows/${target.id}/costs`)
check(!JSON.stringify(bCosts.body).includes('verify.mjs'), 'another visitor does not see visitor A\'s expense')
const bVenue = venueId ? await api(b.page, `/api/venues/${venueId}`) : { body: null }
check(!JSON.stringify(bVenue.body).includes('1 Verification Way'), 'another visitor does not see visitor A\'s administrator edit')
await shot(b.page, 'member-home-mobile')

// Tampering: visitor A's change journal does not work in visitor B's browser (bound to A's workspace and signed).
const bJournal = (await b.context.cookies()).filter((c) => c.name.startsWith('st-demo-changes'))
const aJournal = (await a.context.cookies()).filter((c) => c.name.startsWith('st-demo-changes'))
check(aJournal.length > 0, 'visitor A has a change journal')
await b.context.addCookies(aJournal)
const bAfterSteal = await api(b.page, `/api/rsvps/${target.id}`)
check(!going(bAfterSteal, 'jordan'), 'a journal copied from another visitor is ignored')
await b.context.clearCookies({ name: /^st-demo-changes/ })
await b.context.addCookies(bJournal)
const forged = aJournal.map((c) => ({ ...c, value: c.value.slice(0, -4) + (c.value.endsWith('AAAA') ? 'BBBB' : 'AAAA') }))
await a.context.addCookies(forged)
const aForged = await api(a.page, `/api/rsvps/${target.id}`)
check(!going(aForged, 'jordan'), 'an edited journal is rejected (signature)')
await a.context.addCookies(aJournal)
check(going(await api(a.page, `/api/rsvps/${target.id}`), 'jordan'), 'the genuine journal still works')

// --- Reset affects only visitor A -----------------------------------------------------------------------------------
await b.page.reload()
const bWrite = await api(b.page, '/api/rsvp', { method: 'POST', body: JSON.stringify({ show_id: target.id, status: 'maybe' }) })
check(bWrite.status === 200, 'visitor B saves their own RSVP', JSON.stringify(bWrite).slice(0, 200))
await a.page.goto(`${base}/profile/settings/account`)
await a.page.getByRole('button', { name: 'Reset demo' }).click()
await a.page.getByRole('dialog').getByRole('button', { name: 'Reset demo' }).click()
await a.page.waitForURL((u) => u.pathname === '/auth/login', { timeout: 60000 })
check(await a.page.getByText('The demo was reset').isVisible(), 'reset returns to the chooser with a confirmation')
await signIn(a.page, 'member')
check(await welcomeOpens(a.page), 'after reset the introduction offers the appearance choice again')
check((await api(a.page, '/api/profile/preferences')).body?.theme_id === null, 'after reset no theme is chosen')
await a.page.keyboard.press('Escape')
check(!going(await api(a.page, `/api/rsvps/${target.id}`), 'jordan'), 'after reset visitor A is back to the baseline')
const bMaybe = (await api(b.page, `/api/rsvps/${target.id}`)).body
check(JSON.stringify(bMaybe?.maybe ?? []).includes('jordan'), 'visitor B\'s own change is untouched by A\'s reset',
  JSON.stringify(bMaybe).slice(0, 200) + ' cookies: ' + JSON.stringify((await b.context.cookies()).map((c) => [c.name, c.domain, c.value.length])))

// --- Screens --------------------------------------------------------------------------------------------------------
if (shots) {
  for (const [path, name] of [['/shows', 'shows'], ['/profile', 'my-shows'], ['/profile/recap', 'recap'], ['/profile/badges', 'badges'], ['/profile/merch', 'merch'], ['/profile/spending', 'spending']]) {
    await a.page.goto(base + path); await a.page.waitForTimeout(2000); await shot(a.page, `member-${name}`)
  }
}

await browser.close()
console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed')
process.exit(failures ? 1 : 0)

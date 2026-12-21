// Hosted demo smoke test (TD-01b, FC-050 O-3). Verifies a deployed public demo, by default
// https://show-tracker.emontofazzal.com, with the checks of DEPLOYMENT-GUIDE §5 (private documentation): the chooser, both
// roles, an RSVP that persists and stays private to this visit, Not going after a ticket status and across the account
// switch, Sign out, the administrator's demo notices, refused operations (Apple Music search included), visitor
// isolation (a copied journal is ignored, an edited one is rejected, a signed-out session cannot be replayed), the demo
// legal texts, the deployed commit, and Reset.
//
// Read-only for everyone else: the demo keeps each visitor's changes only in that visitor's own signed cookies, so the
// server stores nothing. This script starts from fresh browser sessions with no cookies, writes only inside its own
// visits (one RSVP, Not going, one appearance choice), refuses operations without changing anything, and resets its
// visit at the end. The isolation checks move cookies only between the script's own throwaway sessions; it never uses a
// cookie it did not create. It acts only after the target has shown the demo chooser: it refuses any other site,
// including the production application.
//
// Requires Playwright Core and a Chromium build, as demo/verify.mjs does:
//   DEMO_PLAYWRIGHT=file:///…/playwright-core/index.mjs  CHROMIUM_PATH=…/chrome.exe \
//   node demo/smoke.mjs [base] --expect-commit <sha> [--shots <dir>]
// Exits non-zero on any failed check. The deployed revision check is mandatory on a hosted demo: --expect-commit names
// the commit `/sw.js` must report. A local demo (http://localhost or 127.0.0.1) is accepted for trying the script; there
// the check is reported as not applicable, because a local build serves the checked-in public/sw.js.
// Run it from a checkout of the commit being verified (the update procedure's isolated environment): it uses that
// commit's page addresses and controls, so an older deployment can fail where its routes differ.
import { mkdirSync } from 'node:fs'

const args = process.argv.slice(2)
const option = (name) => { const at = args.indexOf(name); return at === -1 ? null : args.splice(at, 2)[1] }
const expectCommit = option('--expect-commit')
const shots = option('--shots')
const base = (args[0] ?? 'https://show-tracker.emontofazzal.com').replace(/\/$/, '')
const target = new URL(base)
const local = target.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(target.hostname)
if (target.protocol !== 'https:' && !local) throw new Error('smoke.mjs targets an https demo address, or a local demo')
if (/(^|\.)edmadoptionclinic\.org$/i.test(target.hostname)) throw new Error('smoke.mjs refuses the production application')
if (expectCommit && !/^[0-9a-f]{7,40}$/i.test(expectCommit)) throw new Error('--expect-commit needs a commit SHA (7 to 40 hex characters)')
if (!local && !expectCommit) throw new Error('smoke.mjs needs --expect-commit <sha> for a hosted demo: the deployed revision check is mandatory')
if (shots) mkdirSync(shots, { recursive: true })

let failures = 0
let stage = 'start'
const check = (ok, label, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${!ok && detail ? ` :: ${detail}` : ''}`)
  if (!ok) failures++
}
const shot = async (page, name) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }) }

// --- 1. The chooser, before anything else: stop unless this is the demo --------------------------------------------
const chooser = await fetch(`${base}/auth/login`, { redirect: 'follow' })
const chooserHtml = (await chooser.text()).replace(/<!-- -->/g, '')
const isDemo = chooser.ok && /Explore Show Tracker/.test(chooserHtml) && /Continue as a member/.test(chooserHtml) && /Continue as an administrator/.test(chooserHtml)
check(isDemo, 'the sign-in page is the demo chooser (two choices)', `${chooser.status} ${new URL(chooser.url).host}`)
if (!isDemo) {
  console.error('\nNot a demo deployment (or a sign-in wall such as Vercel Authentication): nothing was done.')
  process.exit(1)
}
check(/Version \d+\.\d+\.\d+/.test(chooserHtml), 'the chooser shows the version')
check(/24 hours/.test(chooserHtml), 'the chooser says changes are kept for 24 hours')
check(!/vercel\.com\/login|Log in to Vercel/i.test(chooserHtml), 'no Vercel sign-in page')

const { chromium } = await import(process.env.DEMO_PLAYWRIGHT ?? 'playwright-core')
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
// A step that cannot continue (a control that never appears) is a failure, reported like any other; the browser and
// its throwaway sessions are closed either way.
process.on('uncaughtException', async (error) => {
  check(false, 'the smoke test ran to the end', `${stage}: ${error.message.split('\n')[0]}`)
  await browser.close().catch(() => {})
  console.log(`\n${failures} check(s) failed`)
  process.exit(1)
})

/** A fresh browser session (no cookies) signed in through the chooser, as a visitor does. */
async function visit(role, viewport = { width: 1280, height: 900 }) {
  const context = await browser.newContext({ viewport })
  const page = await context.newPage()
  page.on('dialog', (dialog) => dialog.dismiss().catch(() => {}))
  await signIn(page, role)
  return { context, page }
}
async function signIn(page, role) {
  await page.goto(`${base}/auth/login`)
  await page.getByRole('button', { name: role === 'admin' ? /Continue as an administrator/ : /Continue as a member/ }).click()
  await page.waitForURL((u) => !u.pathname.startsWith('/auth'), { timeout: 60000 })
}
const appearanceStep = (page, timeout = 30000) => page.getByRole('dialog').getByRole('heading', { name: 'Choose your look' })
  .waitFor({ state: 'visible', timeout }).then(() => true, () => false)
/** A same-origin request from the page, with this visit's own cookies, as the application makes it. */
const api = (page, path, init = {}) => page.evaluate(async ({ path, init }) => {
  const response = await fetch(path, { ...init, headers: { 'Content-Type': 'application/json', ...(init.headers ?? {}) } })
  let body = null
  try { body = await response.json() } catch { /* not JSON */ }
  return { status: response.status, body }
}, { path, init })
/** Closes the introduction if it is open (after a lost journal it can reappear), so the next control is reachable. */
async function closeIntroduction(page) {
  await page.waitForLoadState('load')
  const skip = page.getByRole('dialog').getByRole('button', { name: 'Skip' })
  if (await skip.waitFor({ state: 'visible', timeout: 8000 }).then(() => true, () => false)) {
    check(false, 'the introduction did not reappear during the visit')
    await skip.click()
  }
}
const status = (rsvps, username) => ['going', 'maybe', 'not_going'].find((key) => (rsvps.body?.[key] ?? []).some((m) => m.username === username)) ?? null

// --- 2. Member ------------------------------------------------------------------------------------------------------
const a = await visit('member')
check(new URL(a.page.url()).pathname === '/', 'member sign-in lands on Home')
check(await appearanceStep(a.page), 'a first visit opens the introduction at "Choose your look"')
await a.page.keyboard.press('Escape')
check(await a.page.locator('header').getByText('Demo', { exact: true }).isVisible(), 'the Demo indicator is shown')
await a.page.waitForLoadState('load')
check(await a.page.locator('img[src*="demo-art%2Fposters"], img[src*="demo-art/posters"]').count() > 0, 'Home shows posters')
await shot(a.page, 'member-home')
await a.page.goto(`${base}/music`)
await a.page.waitForLoadState('load')
check(await a.page.locator('img[src*="demo-art%2Fcovers"], img[src*="demo-art/covers"]').first().waitFor({ timeout: 30000 }).then(() => true, () => false), 'Music shows cover art')

const me = (await api(a.page, '/api/profile')).body?.username ?? 'jordan'
const upcoming = (await api(a.page, '/api/shows/upcoming')).body ?? []
check(upcoming.length > 0, 'upcoming shows load')
const statuses = await Promise.all(upcoming.map(async (show) => ({ show, rsvps: await api(a.page, `/api/rsvps/${show.id}`) })))
const free = statuses.find(({ rsvps }) => status(rsvps, me) === null)?.show
const ticketed = statuses.find(({ show, rsvps }) => show.id !== free?.id && (rsvps.body?.going ?? []).some((m) => m.username === me && m.ticketStatus))?.show

// 3. An RSVP persists, in this visit only.
if (free) {
  const saved = await api(a.page, '/api/rsvp', { method: 'POST', body: JSON.stringify({ show_id: free.id, status: 'going' }) })
  check(saved.status === 200, 'an RSVP is saved', JSON.stringify(saved).slice(0, 200))
  await a.page.reload()
  check(status(await api(a.page, `/api/rsvps/${free.id}`), me) === 'going', 'the RSVP survives a reload')
  const b = await visit('member', { width: 390, height: 844 })
  check(status(await api(b.page, `/api/rsvps/${free.id}`), me) === null, 'another visitor does not see this visit\'s RSVP')

  // Isolation: this visit's journal cookie does not work in another visit (bound and signed), and an edited one is
  // rejected. Both sessions are this script's own; each gets its genuine journal back afterwards.
  const aJournal = (await a.context.cookies()).filter((c) => c.name.startsWith('st-demo-changes'))
  const bJournal = (await b.context.cookies()).filter((c) => c.name.startsWith('st-demo-changes'))
  check(aJournal.length > 0, 'this visit carries a change journal cookie')
  await b.context.addCookies(aJournal)
  check(status(await api(b.page, `/api/rsvps/${free.id}`), me) === null, 'a journal copied into another visit is ignored')
  await b.context.clearCookies({ name: /^st-demo-changes/ })
  if (bJournal.length) await b.context.addCookies(bJournal)
  const edited = aJournal.map((c) => ({ ...c, value: c.value.slice(0, -4) + (c.value.endsWith('AAAA') ? 'BBBB' : 'AAAA') }))
  await a.context.addCookies(edited)
  check(status(await api(a.page, `/api/rsvps/${free.id}`), me) === null, 'an edited journal is rejected (signature)')
  await a.context.addCookies(aJournal)
  check(status(await api(a.page, `/api/rsvps/${free.id}`), me) === 'going', 'the genuine journal still works')
  await b.context.close()
} else check(false, 'an upcoming show without this member\'s RSVP exists in the seed')

// 8. Not going after a ticket status persists, and the rest of the visit survives it (FC-049).
if (ticketed) {
  const notGoing = await api(a.page, '/api/rsvp', { method: 'POST', body: JSON.stringify({ show_id: ticketed.id, status: 'not_going' }) })
  check(notGoing.status === 200, 'Not going is saved on a show with a ticket status', JSON.stringify(notGoing).slice(0, 200))
  await a.page.goto(`${base}/shows`)
  check(status(await api(a.page, `/api/rsvps/${ticketed.id}`), me) === 'not_going', 'Not going survives a reload and another page')
  if (free) check(status(await api(a.page, `/api/rsvps/${free.id}`), me) === 'going', 'the earlier RSVP survives Not going')
} else check(false, 'an upcoming show where this member has a ticket status exists in the seed')

const look = await api(a.page, '/api/profile/preferences', { method: 'PATCH', body: JSON.stringify({ theme_id: 'lemonade', appearance_mode: 'light' }) })
check(look.status === 200, 'an appearance choice is saved', JSON.stringify(look).slice(0, 200))

// Refused operations: each is refused before anything changes.
const cron = await a.page.evaluate(async () => (await fetch('/api/cron/apple-music-releases', { headers: { Authorization: 'Bearer anything' } })).status)
check(cron === 401 || cron === 403, 'scheduled jobs are refused', String(cron))
const proxy = await api(a.page, '/api/image-proxy?url=https%3A%2F%2Fi.scdn.co%2Fimage%2Fx')
check(proxy.status === 403 && proxy.body?.demo === true, 'the image proxy refuses outside images', JSON.stringify(proxy).slice(0, 200))
const upload = await a.page.evaluate(async () => (await fetch('/api/upload-poster', { method: 'POST', body: new FormData() })).status)
check(upload === 403, 'uploads are refused', String(upload))
const audit = await api(a.page, '/api/audit/admin')
check(audit.status === 401 || audit.status === 403, 'a member cannot read the audit log', String(audit.status))
const role = await a.context.request.post(`${base}/auth/demo`, { form: { role: 'superuser' }, headers: { Origin: base }, maxRedirects: 0 })
check(role.status() === 400, 'an unknown demo role is refused', String(role.status()))
const crossSite = await a.context.request.post(`${base}/auth/demo`, { form: { role: 'admin' }, headers: { Origin: 'https://evil.example' }, maxRedirects: 0 })
check(crossSite.status() === 403, 'a cross-site demo sign-in is refused', String(crossSite.status()))

// 9. Sign out from Settings → Account returns to the chooser (PRA-008, FC-049).
stage = 'Sign out'
const memberSession = (await a.context.cookies()).filter((c) => c.name.startsWith('sb-'))
await a.page.goto(`${base}/profile/settings/account`)
await closeIntroduction(a.page)
await a.page.getByRole('button', { name: 'Sign out' }).click()
await a.page.getByRole('dialog').getByRole('button', { name: 'Sign out' }).click() // FT-0354: signing out asks first
check(await a.page.waitForURL((u) => u.pathname === '/auth/login', { timeout: 60000 }).then(() => true, () => false), 'Sign out returns to the chooser')
// The member's session from before Sign out, replayed in a fresh session of this script with the visit's own cookies.
const replay = await browser.newContext()
await replay.addCookies([...memberSession, ...(await a.context.cookies()).filter((c) => c.name.startsWith('st-demo-'))])
const replayed = await replay.request.get(`${base}/api/profile`)
check(memberSession.length > 0 && replayed.status() === 401, 'a signed-out session cannot be replayed', `${memberSession.length} session cookies, ${replayed.status()}`)
await replay.close()

// --- 4. Administrator, same visit ----------------------------------------------------------------------------------
stage = 'administrator'
await signIn(a.page, 'admin')
const theme = await a.page.locator('html').getAttribute('data-color-theme')
check(theme === 'lemonade', 'the appearance chosen as the member is kept', String(theme))
check(!(await appearanceStep(a.page, 4000)), 'the introduction does not reappear')
if (free) check(status(await api(a.page, `/api/rsvps/${free.id}`), me) === 'going', 'the administrator sees the member\'s RSVP (same visit)')
if (ticketed) check(status(await api(a.page, `/api/rsvps/${ticketed.id}`), me) === 'not_going', 'Not going follows the visit across the account switch')
const outbound = await api(a.page, '/api/artists/apple-music/search?q=Kestrel')
check(outbound.status === 503 && JSON.stringify(outbound.body).includes('not connected'), 'outbound services stay refused (Apple Music search)', JSON.stringify(outbound).slice(0, 200))
await a.page.goto(`${base}/profile/settings/registration`)
check(await a.page.getByText(/invitations are saved to your private copy of the demo/).first().waitFor({ timeout: 30000 }).then(() => true, () => false), 'administration pages show their demo notices')
await shot(a.page, 'admin-registration')

// --- 6, 7. Legal texts and the deployed commit -----------------------------------------------------------------------
for (const path of ['/privacy', '/terms']) {
  await a.page.goto(`${base}${path}`)
  check(await a.page.getByText('Show Tracker public demo').first().isVisible(), `${path} shows the demo text`)
}
const sw = await (await fetch(`${base}/sw.js`)).text()
const version = sw.match(/VERSION\s*=\s*['"]([^'"]+)['"]/)?.[1] ?? null
check(Boolean(version), '/sw.js names its VERSION', sw.slice(0, 120))
// The deployed revision: mandatory on a hosted demo (checked at start). A local build serves the checked-in file, so
// there the check does not apply and is reported as such, not as a pass or a failure.
if (local) console.log(`N/A /sw.js deployment identity: not applicable to a local demo (checked-in VERSION ${version}); verify it on the hosted demo`)
else check(Boolean(version) && version.endsWith(expectCommit.slice(0, 7)), `/sw.js VERSION names the deployed commit ${expectCommit.slice(0, 7)}`, String(version))

// --- 5. Reset ends the visit: back to the chooser, and the next entry starts fresh -----------------------------------
stage = 'Reset demo'
await a.page.goto(`${base}/profile/settings/account`)
await closeIntroduction(a.page)
await a.page.getByRole('button', { name: 'Reset demo' }).click()
await a.page.getByRole('dialog').getByRole('button', { name: 'Reset demo' }).click()
check(await a.page.waitForURL((u) => u.pathname === '/auth/login', { timeout: 60000 }).then(() => true, () => false), 'Reset demo returns to the chooser')
check(await a.page.getByText('The demo was reset').isVisible(), 'the chooser confirms the reset')
await signIn(a.page, 'member')
check(await appearanceStep(a.page), 'after the reset the introduction offers the appearance choice again')
if (free) check(status(await api(a.page, `/api/rsvps/${free.id}`), me) === null, 'after the reset the visit is back to the baseline')
await a.page.keyboard.press('Escape')
await a.page.goto(`${base}/profile/settings/account`)
await closeIntroduction(a.page)
await a.page.getByRole('button', { name: 'Reset demo' }).click()
await a.page.getByRole('dialog').getByRole('button', { name: 'Reset demo' }).click()
await a.page.waitForURL((u) => u.pathname === '/auth/login', { timeout: 60000 }).catch(() => {})
await a.context.close()

await browser.close()
console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed')
process.exit(failures ? 1 : 0)

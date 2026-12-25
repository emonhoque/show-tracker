// Opens a window in which a person signs in to one or more hosted Previews, and keeps each sign-in for pages.mjs (PERF_STATE).
//
//   node scripts/perf/hosted-signin.mjs <folder> <name>=<https address> [<name>=<https address>]
//
// Nobody's password is read or written here: the person types it into the pages themselves. What is saved is the browser's cookies, in
// <folder>/<name>.state.json. The folder must be git-ignored; delete the files when the measurement is done, and sign out of the session.
import fs from 'node:fs'
import path from 'node:path'
import { PLAYWRIGHT } from './lib.mjs'

const [folder, ...targets] = process.argv.slice(2)
fs.mkdirSync(folder, { recursive: true })
const { chromium } = await import(PLAYWRIGHT)
const instance = await chromium.launch({ headless: false, args: ['--window-size=1100,900'] })
const context = await instance.newContext({ viewport: null })
let gone = false
instance.on('disconnected', () => { gone = true })
for (const target of targets) {
  const [name, address] = [target.slice(0, target.indexOf('=')), target.slice(target.indexOf('=') + 1)]
  const host = new URL(address).host
  const page = await context.newPage()
  await page.goto(address).catch(() => {})
  console.log(`${name}: waiting for the sign-in`)
  for (const until = Date.now() + 50 * 60e3; ;) {
    if (gone || Date.now() > until) { console.log(`${name}: not signed in (${gone ? 'the window was closed' : 'no sign-in in 50 minutes'})`); process.exit(1) }
    const signed = (await context.cookies(address).catch(() => [])).some((cookie) => cookie.domain.replace(/^\./, '') === host && /auth-token/.test(cookie.name) && !/code-verifier/.test(cookie.name))
    if (signed && !page.isClosed() && new URL(page.url()).host === host && !page.url().includes('/auth/')) break
    await new Promise((done) => setTimeout(done, 1000))
  }
  await page.waitForTimeout(3000)
  // Only this address's cookies: the Vercel account's own are not needed and are not kept.
  const state = await context.storageState()
  fs.writeFileSync(path.join(folder, `${name}.state.json`), JSON.stringify({ cookies: state.cookies.filter((cookie) => cookie.domain.replace(/^\./, '') === host), origins: [] }))
  console.log(`${name}: signed in`)
}
await instance.close()

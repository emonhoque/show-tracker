// Shared by the measurements of scripts/perf: the bench facts, the browser, sign-in and small statistics.
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { DIR, PROXY_PORT } from './stack.mjs'

export const APP = process.env.PERF_APP ?? 'http://127.0.0.1:3460'
export const PROXY = `http://127.0.0.1:${PROXY_PORT}`
export const bench = JSON.parse(fs.readFileSync(path.join(DIR, 'bench.json'), 'utf8'))
export const RESULTS = process.env.PERF_RESULTS ?? path.join(DIR, 'results')
fs.mkdirSync(RESULTS, { recursive: true })
/** Whether this file was started itself, not read by another. */
export const isMain = (url) => url === pathToFileURL(process.argv[1]).href

/** A network of a phone on good mobile reception or home Wi-Fi: 40 ms there and back, 20 Mbit/s down, a processor four times slower than this computer's. */
export const GOOD = { latency: 40, down: 20e6 / 8, up: 8e6 / 8, cpu: 4 }
/** Slow reception: the profile of the earlier passes, for comparison. */
export const SLOW = { latency: 150, down: 1.6e6 / 8, up: 750e3 / 8, cpu: 4 }

/** The same good network on a recent phone, whose processor is about as fast as this computer's; the other profiles stand for a mid-range one. */
export const RECENT = { ...GOOD, cpu: 1 }

/**
 * PERF_STATE: the signed-in browser state `hosted-signin.mjs` saved, to measure a hosted Preview. There is no latency proxy there, so calls to
 * Supabase are not counted. The state is a sign-in: it stays in a git-ignored folder and is deleted after the measurement.
 */
export const STATE = process.env.PERF_STATE
/** The network as it is, for a hosted address: only the processor is slowed. */
export const REAL = { cpu: 4 }
export const REAL_RECENT = { cpu: 1 }

/** The member's Supabase calls since the last time, and forgets them. */
export const dump = async (member) => STATE ? [] : (await (await fetch(`${PROXY}/__dump?member=${bench.users[member]}`)).json()).map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'of')))
export const quantile = (values, q) => {
  const sorted = values.filter((v) => v != null).sort((a, b) => a - b)
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)] : null
}
export const median = (values) => quantile(values, 0.5)
export const p95 = (values) => quantile(values, 0.95)

export const PLAYWRIGHT = process.env.PERF_PLAYWRIGHT ?? 'file:///D:/Development/Tools/show-tracker-browser/node_modules/playwright-core/index.mjs'
export async function browser() {
  const { chromium } = await import(PLAYWRIGHT)
  return chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, headless: true })
}

/** The pages read the user agent once, to bring a phone what it lists (app/profile/page.tsx). */
const PHONE = 'Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0.0 Mobile Safari/537.36'

export async function signedIn(instance, member, options = {}) {
  const context = await instance.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, userAgent: PHONE, serviceWorkers: 'block', ...(STATE && { storageState: STATE }), ...options })
  if (STATE) return context
  const page = await context.newPage()
  await page.goto(`${APP}/auth/login`)
  await page.fill('input[name=email]', `${member}@example.test`)
  await page.fill('input[name=password]', bench.password)
  await Promise.all([page.waitForURL((url) => !url.pathname.startsWith('/auth/'), { timeout: 30000 }), page.click('button[type=submit]')])
  await page.close()
  return context
}

export async function throttle(page, profile) {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Network.enable')
  if (profile.latency !== undefined) await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: profile.latency, downloadThroughput: profile.down, uploadThroughput: profile.up })
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: profile.cpu })
}

/**
 * How many rounds of calls ran one after another: a call that starts after every call of the round before it has begun to answer opens a
 * new round. It is what a member waits for; the number of calls is what the database is asked.
 */
export function depth(rows) {
  const calls = [...rows].sort((a, b) => a.at - b.at)
  const ends = []
  for (const call of calls) {
    const before = ends.filter((entry) => entry.end <= call.at + 2)
    ends.push({ end: call.end, level: 1 + Math.max(0, ...before.map((entry) => entry.level)) })
  }
  return Math.max(0, ...ends.map((entry) => entry.level))
}

export const save = (name, data) => fs.writeFileSync(path.join(RESULTS, `${name}.json`), JSON.stringify({ at: new Date().toISOString(), ...data }, null, 1))

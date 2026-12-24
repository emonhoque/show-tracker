// What the server draws before any code runs, and whether the browser agrees with it when it takes the page over:
//   node scripts/perf/opens.mjs [member=ordinary] [filter] [compact]
// "compact": the device has chosen Compact cards and closed the notification tip, which the server cannot know.
// Each page is opened twice, by a phone far from Boston with another language: with scripts off (the characters a member can read, and
// the placeholders left) and with them on (React's hydration errors, 418 and its kin, and any other error in the console).
import { APP, bench, browser, signedIn } from './lib.mjs'

const [member = 'ordinary', filter = '', choice = ''] = process.argv.slice(2)
const { show, past, artist, venue, group, festival } = bench.pages ?? bench
const paths = { home: '/', concert: '/companion', day: `/shows/${show.slug}/day`, 'festival mode': `/series/${festival.slug}/festival`, 'my shows': '/shows/history', shows: '/shows', show: `/shows/${show.slug}`, 'past show': `/shows/${past.slug}`, artist: `/artists/${artist.slug}`, venue: `/venues/${venue.slug}`, group: `/series/${group.slug}`,
  festival: `/series/${festival.slug}`, music: '/music', profile: '/profile', badges: '/profile/badges', recap: '/profile/recap', goals: '/profile/goals', merch: '/profile/merch', passport: '/profile/passport',
  notifications: '/notifications', member: '/member/benchlarge', settings: '/profile/settings' }
const instance = await browser()
const away = { timezoneId: 'Asia/Tokyo', locale: 'fr-FR' }
const context = await signedIn(instance, member, away)
if (choice === 'compact') await context.addInitScript(() => { localStorage.setItem('show-tracker-show-density', 'compact'); localStorage.setItem('show-tracker-notification-swipe-hint', '1') })
// Anything a member sees before it changes under them: noted at every frame until the page is taken over.
await context.addInitScript(() => {
  window.undecidedSeen = 0
  const look = () => {
    for (const node of document.querySelectorAll('[data-undecided]')) if (node.checkVisibility({ visibilityProperty: true })) window.undecidedSeen += 1
    requestAnimationFrame(look)
  }
  requestAnimationFrame(look)
})
const still = await instance.newContext({ viewport: { width: 390, height: 844 }, userAgent: await (async () => { const page = await context.newPage(); const agent = await page.evaluate(() => navigator.userAgent); await page.close(); return agent })(),
  javaScriptEnabled: false, serviceWorkers: 'block', storageState: await context.storageState(), ...away })
await Promise.all(Object.entries(paths).filter(([name]) => name.includes(filter)).map(async ([name, path]) => {
  const drawn = await still.newPage()
  await drawn.goto(APP + path)
  const main = drawn.locator('main').first()
  const text = (await main.innerText({ timeout: 5000 }).catch(() => '')).replace(/\s+/g, ' ')
  const waiting = await drawn.locator('main [data-slot=skeleton]:visible').count()
  await drawn.close()
  const page = await context.newPage()
  const errors = []
  page.on('console', (message) => { if (message.type() === 'error' && !/_vercel\//.test(message.text() + message.location().url)) errors.push(`${message.text().slice(0, 160)} ${message.location().url}`) })
  page.on('pageerror', (error) => errors.push(String(error.message).slice(0, 160)))
  await page.goto(APP + path)
  await page.waitForTimeout(3000)
  const seen = await page.evaluate(() => window.undecidedSeen)
  await page.close()
  console.log(`${name.padEnd(14)} drawn ${String(text.length).padStart(5)}  placeholders ${String(waiting).padStart(3)}  undecided frames ${seen}  errors ${errors.length}${errors.length ? ` ${errors[0]}` : ''}  "${text.slice(0, 60)}"`)
}))
await instance.close()

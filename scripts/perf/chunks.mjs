// What JavaScript each page's document asks for, compressed, and which known libraries are in it. Reads a finished build and a running
// server; nothing is measured in a browser.
//
//   node scripts/perf/chunks.mjs [path ...]
import { gzipSync } from 'node:zlib'
import { APP, bench, browser, signedIn } from './lib.mjs'

const { show } = bench
const paths = process.argv.length > 2 ? process.argv.slice(2) : ['/', '/shows', `/shows/${show.slug}`, '/music', '/profile', '/profile/badges', '/profile/recap', '/profile/passport', '/settings']
const MARKS = { zod: /ZodError|invalid_union/, supabase: /GoTrueClient|supabase\.auth\.token/, artwork: /createArtwork|toBlob\(/, 'date-fns': /lessThanXSeconds/, radix: /DismissableLayer/, reactdom: /onCommitFiberUnmount/, confetti: /confetti/i, lucide: /lucide lucide-/ }
const instance = await browser()
const context = await signedIn(instance, 'ordinary')
const sizes = new Map()
const measure = async (url) => {
  if (!sizes.has(url)) {
    const text = await (await fetch(url)).text()
    sizes.set(url, { kb: gzipSync(text).length / 1024, marks: Object.keys(MARKS).filter((name) => MARKS[name].test(text)) })
  }
  return sizes.get(url)
}
const pages = {}
for (const path of paths) {
  const html = await (await context.request.get(APP + path)).text()
  const urls = [...new Set([...html.matchAll(/\/_next\/static\/[^"'\\ ]+?\.js/g)].map(([url]) => APP + url))]
  pages[path] = urls
  const rows = await Promise.all(urls.map(async (url) => ({ url, ...(await measure(url)) })))
  console.log(`${path.padEnd(44)} ${String(Math.round(rows.reduce((sum, row) => sum + row.kb, 0))).padStart(4)}K in ${rows.length} files`)
}
const shared = Object.values(pages).reduce((all, urls) => all.filter((url) => urls.includes(url)))
console.log(`\non every page: ${Math.round((await Promise.all(shared.map(measure))).reduce((sum, row) => sum + row.kb, 0))}K`)
for (const [url, { kb, marks }] of [...sizes].sort((a, b) => b[1].kb - a[1].kb).slice(0, 34)) {
  const on = Object.entries(pages).filter(([, urls]) => urls.includes(url)).map(([path]) => path)
  console.log(`${kb.toFixed(1).padStart(6)}K ${url.split('/').pop().padEnd(24)} ${marks.join(',').padEnd(34)} ${on.length === paths.length ? 'all' : on.join(' ').slice(0, 110)}`)
}
await instance.close()

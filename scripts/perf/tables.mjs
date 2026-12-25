// Two or more result files of pages.mjs side by side, as Markdown for a report.
//
//   node scripts/perf/tables.mjs <load|tap> <time|cost> <title=file> <title=file> [...]
//
// `time`: the first screen (median, then 95th percentile) of every state, and the last against the first. `cost`: what it took.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { RESULTS } from './lib.mjs'

const [what, kind, ...states] = process.argv.slice(2)
if (!states.length) throw new Error('Usage: tables.mjs <load|tap> <time|cost> <title=file> ...')
const data = states.map((state) => {
  const [title, file] = state.split('=')
  return { title, pages: JSON.parse(readFileSync(path.join(RESULTS, `${file}.json`), 'utf8'))[what] }
})
const row = (cells) => console.log(`| ${cells.join(' | ')} |`)
const first = data[0].pages, last = data.at(-1).pages
const names = [...new Set(data.flatMap(({ pages }) => Object.keys(pages)))]
const across = (name, field) => data.map(({ pages }) => pages[name]?.[field] ?? 'none').join(' → ')

if (kind === 'time') {
  const extra = what === 'tap' ? [['Feedback', 'feedback']] : [['First byte', 'ttfb'], ['Largest paint', 'lcp']]
  const head = [what === 'tap' ? 'Tap' : 'Page', ...data.flatMap(({ title }) => [`${title} ms`, 'p95']), 'Change', 'All content', ...extra.map(([title]) => title), 'Layout shift']
  row(head)
  row(head.map(() => '---'))
  for (const name of names) {
    const a = first[name]?.screen, b = last[name]?.screen
    const change = a && b ? Math.round((b / a - 1) * 100) : null
    row([name.replaceAll('>', 'to'), ...data.flatMap(({ pages }) => [pages[name]?.screen ?? 'none', pages[name]?.screenP95 ?? 'none']),
      change === null ? '' : `${change > 0 ? '+' : change < 0 ? '−' : ''}${Math.abs(change)} %`, across(name, 'content'), ...extra.map(([, field]) => across(name, field)), across(name, 'shift')])
  }
} else {
  const fields = [['Supabase calls', 'supabase'], ['API requests', 'api'], ['Ahead-fetched', 'prefetch'], ['Requests', 'requests'], ['JavaScript KB', 'js'], ['Script files', 'jsFiles'], ['Image KB', 'imageKb'], ['Long tasks ms', 'long'], ['Elements', 'nodes']]
  row([what === 'tap' ? 'Tap' : 'Page', ...fields.map(([title]) => title)])
  row(['---', ...fields.map(() => '---')])
  for (const name of names) row([name.replaceAll('>', 'to'), ...fields.map(([, field]) => across(name, field))])
  const sum = (pages, field) => names.reduce((total, name) => total + (pages[name]?.[field] ?? 0), 0)
  row(['**together**', ...fields.map(([, field]) => data.map(({ pages }) => sum(pages, field)).join(' → '))])
}

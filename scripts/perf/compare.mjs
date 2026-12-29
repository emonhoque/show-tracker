// Two checkpoints side by side, for a person and for a program.
//
//   node scripts/perf/compare.mjs <before> <after> [--out report.md] [--json result.json] [--all]
//
// <before> and <after> are labels under <PERF_DIR>/results or folders. The report lists what changed by more than the limits of
// thresholds.json; everything else only with --all. The exit code is 1 when something regressed, 2 when the two cannot be compared.
//
// Counts (calls, rounds, repeats, kilobytes, scripts) do not depend on the computer, so checkpoints of any two days can be compared by them.
// Times do: they are judged only when both ran on the same kind of computer with the same data, and are otherwise printed without a verdict.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { DIR } from './stack.mjs'
import { isMain } from './results.mjs'

const read = (file) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null)
export function openCheckpoint(name) {
  const folder = existsSync(path.join(name, 'checkpoint.json')) ? name : path.join(DIR, 'results', name)
  const facts = read(path.join(folder, 'checkpoint.json'))
  if (!facts) throw new Error(`No checkpoint in ${folder}`)
  const { label } = facts
  return { facts, bundles: read(path.join(folder, `bundles-${label}.json`)), endpoints: read(path.join(folder, `endpoints-${label}.json`)), far: read(path.join(folder, `endpoints-${label}-far.json`)), soak: read(path.join(folder, `soak-${label}.json`)),
    pages: Object.fromEntries(['recent', 'good', 'slow'].map((profile) => [profile, read(path.join(folder, `pages-${label}-${profile}-ordinary.json`))])), memory: read(path.join(folder, `memory-${label}.json`)) }
}

/** Every figure of a checkpoint as [group, name, measure, value]. */
export function figures({ bundles, endpoints, far, soak, pages, memory }) {
  const rows = []
  const add = (group, name, values) => { for (const [measure, value] of Object.entries(values)) if (typeof value === 'number') rows.push([group, name, measure, value]) }
  if (bundles) {
    add('Scripts and styles', 'on every page', { kb: bundles.shared.brotli })
    add('Scripts and styles', 'whole build', { kb: bundles.total.brotli, css: bundles.total.cssBrotli })
    for (const [route, r] of Object.entries(bundles.routes)) add('Scripts by route', route, { kb: r.first })
  }
  for (const [set, title] of [[endpoints, 'Server'], [far, 'Server, distant database']]) if (set) for (const [member, addresses] of Object.entries(set.out)) for (const [name, r] of Object.entries(addresses)) {
    if (r.status < 400) add(`${title}, ${member}`, name, { rounds: r.rounds, calls: r.calls, again: r.again, sentKb: r.wireKb, readKb: r.readKb, ms: r.ms, dbMs: r.db, cpuMs: r.cpu })
  }
  if (soak) add('Server over a long time', 'memory', { slope: soak.slope, heapMb: soak.points.at(-1).heap, residentMb: soak.points.at(-1).rss })
  for (const [profile, set] of Object.entries(pages)) if (set) for (const kind of ['load', 'tap']) for (const [name, r] of Object.entries(set[kind])) add(`Browser, ${profile}, ${kind === 'load' ? 'opening' : 'tap'}`, name, { screenMs: r.screen, contentMs: r.content, requests: r.requests, apiRequests: r.api, apiAgain: r.duplicates, scriptKb: r.js })
  if (memory) add('Browser over a long visit', 'memory', { slope: memory.slope, heapMb: memory.points.at(-1).heap, nodes: memory.points.at(-1).nodes })
  return rows
}

/** Whether a change is more than what two runs of one build differ by. Both limits have to be passed: a share, and an amount. */
export function verdict(measure, before, after, limits, comparableTimes) {
  const limit = limits[measure]
  if (!limit) return 'shown'
  if (limit.time && !comparableTimes) return 'shown'
  const change = after - before
  if (Math.abs(change) < limit.least || Math.abs(change) < Math.abs(before) * limit.share) return 'same'
  return change > 0 ? 'worse' : 'better'
}

export function compare(before, after, limits) {
  const [a, b] = [before.facts, after.facts]
  const sameData = JSON.stringify(a.data.counts) === JSON.stringify(b.data.counts)
  const differences = [
    ...(['processor', 'cores', 'system', 'node'].filter((key) => a.computer[key] !== b.computer[key]).map((key) => `${key}: ${a.computer[key]} / ${b.computer[key]}`)),
    ...(['postgres', 'postgrest', 'auth'].filter((key) => a.stack[key] !== b.stack[key]).map((key) => `${key}: ${a.stack[key]} / ${b.stack[key]}`)),
    ...(sameData ? [] : [`data: ${JSON.stringify(a.data.counts)} / ${JSON.stringify(b.data.counts)}`]),
    ...(['delayMs', 'farDelayMs'].filter((key) => a.settings[key] !== b.settings[key]).map((key) => `${key}: ${a.settings[key]} / ${b.settings[key]}`)),
    ...(a.build.font === b.build.font ? [] : [`font: ${a.build.font} / ${b.build.font} (browser figures cannot be compared)`]),
  ]
  const comparableTimes = differences.length === 0
  const key = (row) => row.slice(0, 3).join('\u0000')
  const [old, now] = [new Map(figures(before).map((row) => [key(row), row])), new Map(figures(after).map((row) => [key(row), row]))]
  const rows = [...now].filter(([id]) => old.has(id)).map(([id, [group, name, measure, value]]) => ({ group, name, measure, before: old.get(id)[3], after: value, verdict: verdict(measure, old.get(id)[3], value, limits, comparableTimes) }))
  const gone = [...new Set([...old].filter(([id]) => !now.has(id)).map(([, [group, name]]) => `${group}: ${name}`))], added = [...new Set([...now].filter(([id]) => !old.has(id)).map(([, [group, name]]) => `${group}: ${name}`))]
  return { sameData, comparableTimes, differences, rows, gone, added }
}

export const WORDS = { kb: 'KB of scripts', css: 'KB of styles', rounds: 'rounds', calls: 'database calls', again: 'repeated calls', sentKb: 'KB sent', readKb: 'KB read', ms: 'ms', dbMs: 'database ms', cpuMs: 'processor ms', slope: 'MB per 1,000', heapMb: 'MB heap', residentMb: 'MB resident', screenMs: 'ms to the first screen', contentMs: 'ms to the whole page', requests: 'requests', apiRequests: 'API requests', apiAgain: 'repeated API requests', scriptKb: 'KB of scripts', nodes: 'elements' }

export function report(before, after, result, all) {
  const { rows } = result
  const describe = ({ facts }) => `**${facts.label}**: version ${facts.build.version}, commit \`${facts.build.commit.slice(0, 8)}\`${facts.build.changed ? ` with ${facts.build.changed} changed files` : ''}, measured ${facts.at.slice(0, 16).replace('T', ' ')} UTC`
  const count = (word) => rows.filter((row) => row.verdict === word).length
  const table = (list) => ['| Where | What | Measure | Before | After | Change |', '| --- | --- | --- | ---: | ---: | ---: |', ...list.map((r) => `| ${r.group} | ${r.name.replaceAll('|', '\\|')} | ${WORDS[r.measure]} | ${r.before} | ${r.after} | ${r.after >= r.before ? '+' : '−'}${Math.abs(Math.round((r.after - r.before) * 10) / 10)}${r.before ? ` (${r.after >= r.before ? '+' : '−'}${Math.abs(Math.round((r.after - r.before) / r.before * 100))} %)` : ''} |`)].join('\n')
  const section = (title, word) => { const list = rows.filter((row) => row.verdict === word).sort((x, y) => Math.abs(y.after / (y.before || 1)) - Math.abs(x.after / (x.before || 1))); return list.length ? `\n## ${title}\n\n${table(list)}\n` : '' }
  const unmeasured = [before, after].filter(({ facts }) => facts.browser !== 'measured').map(({ facts }) => facts.label)
  return [`# ${before.facts.label} and ${after.facts.label}`, '', describe(before), '', describe(after), '',
    `${count('worse')} figures are worse, ${count('better')} better and ${count('same')} the same within the limits of thresholds.json.${count('shown') ? ` ${count('shown')} are not judged.` : ''}`, '',
    result.comparableTimes ? 'Both ran on the same kind of computer, stack and data, so times are judged too.' : `Times are not judged, because the two did not run under the same conditions:\n${result.differences.map((line) => `- ${line}`).join('\n')}`,
    unmeasured.length ? `\nBrowser figures were not measured for ${unmeasured.join(' and ')}: nothing here says how fast a page looks on a phone.` : '\nBrowser figures are emulated on a desktop: a physical phone was not measured.',
    result.gone.length ? `\nOnly before: ${result.gone.join('; ')}.` : '', result.added.length ? `\nOnly after: ${result.added.join('; ')}.` : '',
    section('Worse', 'worse'), section('Better', 'better'), ...(all ? [section('The same', 'same'), section('Not judged', 'shown')] : [])].filter((line, i, list) => line !== '' || list[i - 1] !== '').join('\n') + '\n'
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2)
  const option = (name) => { const at = args.indexOf(`--${name}`); return at === -1 ? null : args.splice(at, 2)[1] }
  const out = option('out'), json = option('json'), all = args.includes('--all')
  const [before, after] = args.filter((word) => word !== '--all').map(openCheckpoint)
  if (!after) throw new Error('Name two checkpoints')
  const limits = JSON.parse(readFileSync(new URL('./thresholds.json', import.meta.url), 'utf8')).measures
  const result = compare(before, after, limits)
  const text = report(before, after, result, all)
  if (out) writeFileSync(out, text); else console.log(text)
  if (json) writeFileSync(json, JSON.stringify({ before: before.facts, after: after.facts, ...result }, null, 1))
  process.exitCode = !result.sameData ? 2 : result.rows.some((row) => row.verdict === 'worse') ? 1 : 0
}

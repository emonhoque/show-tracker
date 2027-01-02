#!/usr/bin/env node
// The porting ledger's command. Plain Node and Git, nothing to install. Usage: node native/porting/ledger.mjs help
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { Repo } from './lib/git.mjs'
import { STATUSES } from './lib/rules.mjs'
import { boundTo, controlsOf, importsOf, withoutTypes } from './lib/scan.mjs'
import { check, closure, decide, emptyLedger, follow, isDefault, navigation, nativeNavigation, progress, serialize, snapshot } from './lib/core.mjs'

const HELP = `The porting ledger: which PWA files and surfaces the native app covers, and what changed since.

  init --baseline <ref>        make the ledger from a commit of the PWA
  update --baseline <ref>      follow the PWA to another commit; every decision is kept
  diff --to <ref>              what update would report, without writing
  report [--json]              progress: files converted, and surfaces verified, counted apart
  check [--strict]             errors in the ledger (exit 1); --strict also fails while reviews wait
  routes                       every route, what leads to it, and addresses no route answers
  show <file|surface>          one entry, with what Git knows about it
  checklist <file|route>       the controls in a source file, or in everything a route shows
  portable [--under path]      modules of lib/ that reach no browser, React, Next.js or Node.js, and what binds the others
  list [--status s] [--under path] [--surfaces]
  set <file|surface>... --status <s> [--native a,b] [--evidence a,b] [--differences "..."] [--note "..."]
  reconcile <file|surface>...  looked at the upstream change; nothing else to record
  acknowledge <address> --note "why no route answers it"

Statuses: ${Object.keys(STATUSES).join(', ')}
A surface is written route:/shows, dialog:components/X.tsx, tab:components/X.tsx#past, and so on.`

const list = (value) => value?.split(',').map((item) => item.trim()).filter(Boolean)
const lines = (title, items, max = 40) => (items.length ? [`\n${title} (${items.length})`, ...items.slice(0, max).map((item) => `  ${item}`), ...(items.length > max ? [`  … ${items.length - max} more`] : [])] : [])

function table(counts) {
  return Object.entries(STATUSES).filter(([id]) => counts[id].total).map(([id, { label }]) => {
    const { total, byRule } = counts[id]
    return `  ${label.padEnd(13)}${String(total).padStart(5)}${byRule ? `   ${byRule} by rule, not reviewed` : ''}`
  })
}

function printFollow(report, ledger) {
  const mark = (path) => { const entry = ledger.files[path]; return entry && !isDefault(entry) ? `${path}  [${entry.status}${entry.native ? `: ${entry.native.join(', ')}` : ''}]` : path }
  return [`PWA ${report.from?.slice(0, 8) ?? '(none)'} -> ${report.to.slice(0, 8)}: ${report.added.length} added, ${report.modified.length} modified, ${report.renamed.length} renamed, ${report.deleted.length + report.gone.length} deleted`,
    ...lines('Deleted in the PWA but decided on here: remove or keep the native code', report.gone.map(mark)),
    ...lines('Renamed', report.renamed.map(({ from, to }) => `${from} -> ${mark(to)}`)),
    ...lines('Added', report.from ? report.added : []), ...lines('Deleted', report.deleted), ...lines('Modified', report.modified.map(mark)),
    ...lines('Classified anew by rule', report.reclassified),
    ...lines('New surfaces', report.from ? report.surfaces.added : []), ...lines('Surfaces gone', [...report.surfaces.deleted, ...report.surfaces.gone])]
}

export function run(argv, { root, out = console.log }) {
  const { values, positionals: [command, ...names] } = parseArgs({ args: argv, allowPositionals: true, options: {
    baseline: { type: 'string' }, to: { type: 'string' }, status: { type: 'string' }, native: { type: 'string' }, evidence: { type: 'string' },
    differences: { type: 'string' }, note: { type: 'string' }, under: { type: 'string' }, json: { type: 'boolean' }, strict: { type: 'boolean' }, surfaces: { type: 'boolean' },
  } })
  if (!command || command === 'help') { out(HELP); return 0 }
  const repo = new Repo(root), file = join(root, 'native/porting/ledger.json')
  const print = (rows) => out(rows.join('\n'))
  const save = (ledger) => writeFileSync(file, serialize(ledger))
  const need = (value, what) => { if (!value) throw new Error(`${command} needs ${what}`); return value }

  if (command === 'init') {
    if (existsSync(file)) throw new Error('There is a ledger already. Use update, which keeps its decisions.')
    const ref = need(values.baseline, '--baseline <ref>'), next = snapshot(repo, ref)
    const { ledger } = follow(emptyLedger(), repo, next, ref)
    save(ledger)
    out(`Ledger made from ${next.commit}: ${Object.keys(ledger.files).length} files, ${Object.keys(ledger.surfaces).length} surfaces`)
    return 0
  }
  if (!existsSync(file)) throw new Error('There is no ledger yet. Run init --baseline <ref>.')
  const ledger = JSON.parse(readFileSync(file, 'utf8'))

  if (command === 'update' || command === 'diff') {
    const ref = command === 'update' ? need(values.baseline, '--baseline <ref>') : need(values.to, '--to <ref>')
    const next = snapshot(repo, ref), { ledger: followed, report } = follow(ledger, repo, next, ref)
    if (command === 'update') save(followed)
    const { reviews } = check(followed, repo, next, root)
    print([...printFollow(report, followed), ...lines('To review', reviews)])
    return 0
  }

  const next = snapshot(repo, ledger.baseline.commit)
  const kindOf = (key) => (ledger.files[key] ? 'files' : ledger.surfaces[key] ? 'surfaces' : null)
  const known = (key) => { if (!kindOf(key)) throw new Error(`The ledger has no entry "${key}"`); return key }

  if (command === 'set' || command === 'reconcile') {
    need(names.length, 'at least one file or surface')
    if (command === 'set') need(values.status, '--status')
    let changed = ledger
    for (const key of names.map(known)) {
      const kind = kindOf(key)
      if (command === 'reconcile' && isDefault(ledger[kind][key])) throw new Error(`${key}: nobody decided on it yet; use set`)
      const fields = command === 'reconcile' ? {} : { status: values.status }
      for (const name of ['native', 'evidence']) if (values[name] !== undefined) fields[name] = list(values[name])
      for (const name of ['differences', 'note']) if (values[name] !== undefined) fields[name] = values[name]
      const native = fields.native ?? ledger[kind][key].native
      if (fields.status === 'verified' && native) {
        if (repo.dirty(native) || !repo.lastCommit(native)) throw new Error(`${key}: commit its native code first, so that the verification names a commit`)
        fields.verifiedAt = repo.lastCommit(native)
      } else if (fields.status) fields.verifiedAt = ''
      changed = decide(changed, kind, key, fields, next)
    }
    // Refuse what would make the ledger wrong, and only that: older problems are not this command's business.
    const old = new Set(check(ledger, repo, next, root).errors)
    const wrong = check(changed, repo, next, root).errors.filter((error) => !old.has(error))
    if (wrong.length) throw new Error(`Nothing written:\n  ${wrong.join('\n  ')}`)
    save(changed)
    out(`${names.length} ${names.length === 1 ? 'entry' : 'entries'} written against ${next.commit.slice(0, 8)}`)
    return 0
  }
  if (command === 'acknowledge') {
    const address = need(names[0], 'an address')
    save({ ...ledger, addresses: { ...ledger.addresses, [address]: need(values.note, '--note') } })
    return 0
  }
  if (command === 'check') {
    const { errors, reviews } = check(ledger, repo, next, root)
    // The branch itself may have moved on, for instance after merging the PWA's branch into it.
    const head = new Map(repo.changes(ledger.baseline.commit, 'HEAD').filter(({ path }) => !path.startsWith('native/')).map(({ path }) => [path, 1]))
    if (head.size) reviews.push(`this branch holds ${head.size} PWA files that differ from the baseline: run update --baseline <the PWA commit merged here>`)
    print([...lines('Errors', errors, 200), ...lines('To review', reviews, 200), `\n${errors.length} errors, ${reviews.length} to review`])
    return errors.length || (values.strict && reviews.length) ? 1 : 0
  }
  if (command === 'report') {
    const { files, surfaces, kinds } = progress(ledger)
    const waiting = check(ledger, repo, next, root), nav = navigation(next, ledger.addresses), native = nativeNavigation(root)
    const mapped = new Set([...Object.values(ledger.files), ...Object.values(ledger.surfaces)].flatMap((entry) => entry.native ?? []))
    const outsideCount = [...next.left.values()].reduce((sum, n) => sum + n, 0)
    if (values.json) { out(JSON.stringify({ baseline: ledger.baseline, files, surfaces, kinds, outside: outsideCount, errors: waiting.errors.length, reviews: waiting.reviews.length, unlinkedRoutes: nav.unlinked.length }, null, 2)); return 0 }
    const sum = (counts, test) => Object.entries(counts).reduce((total, [id, { total: n }]) => total + (test(STATUSES[id]) ? n : 0), 0)
    const all = sum(files, () => true), toConvert = all - files['backend-only'].total - files['web-only'].total
    const allSurfaces = sum(surfaces, () => true), apart = surfaces['web-only'].total
    print([
      `Baseline ${ledger.baseline.commit.slice(0, 8)} (${ledger.baseline.ref})`,
      `\nFILES: ${sum(files, (status) => status.converted)} of ${toConvert} that need a native answer have one`, ...table(files),
      `  (${outsideCount} tracked files outside the application are left out: ${[...next.left].map(([why, n]) => `${n} ${why}`).join('; ')})`,
      `\nSURFACES: ${surfaces.verified.total} of ${allSurfaces - apart} verified for members. A converted file verifies nothing here.`, ...table(surfaces),
      ...Object.entries(kinds).map(([kind, { total, verified, decided }]) => `  ${kind.padEnd(10)}${String(total).padStart(5)}   ${decided} decided, ${verified} verified`),
      `\n${waiting.errors.length} errors, ${waiting.reviews.length} to review (run check)`,
      ...(native.files.length ? [`Native source files: ${native.files.length}, of which ${native.files.filter((path) => !mapped.has(path)).length} named by no entry`] : []),
    ])
    return 0
  }
  if (command === 'routes') {
    const { reached, unresolved, unlinked } = navigation(next, ledger.addresses)
    print([`${next.routes.size} routes`, ...[...next.routes.keys()].sort().map((route) => `  ${route.padEnd(44)} ${ledger.surfaces[`route:${route}`]?.status ?? '?'}   linked from ${reached.get(route)?.size ?? 0}`),
      ...lines('No written-out link leads here (built from a constant, a notification, an e-mail, or nothing)', unlinked, 200),
      ...lines('Addresses no route answers', [...unresolved].map(([address, places]) => `${address}   ${places.join(', ')}`), 200)])
    return 0
  }
  if (command === 'show') {
    const key = known(names[0]), kind = kindOf(key), entry = ledger[kind][key]
    const source = kind === 'files' ? key : next.surfaces.get(key)
    const importers = [...next.imports].filter(([, files]) => files.includes(source)).map(([path]) => path)
    print([key, JSON.stringify(entry, null, 2), ...(source !== key ? [`source: ${source}`] : []),
      ...(entry.native ? [`native code last changed in ${repo.lastCommit(entry.native) ?? '(not committed yet)'}`] : []),
      ...lines('Also converted into the same native file', Object.entries(ledger.files).filter(([path, other]) => path !== key && other.native?.some((file) => entry.native?.includes(file))).map(([path]) => path)),
      ...lines('Imports', next.imports.get(source) ?? []), ...lines('Used by', importers),
      ...lines('Surfaces in it', [...next.surfaces].filter(([, path]) => path === source).map(([surface]) => surface))])
    return 0
  }
  if (command === 'checklist') {
    const name = need(names[0], 'a file or a route'), page = next.routes.get(name.replace(/^route:/, ''))
    const sources = page ? [...closure(next.imports, page)].filter((path) => path.endsWith('.tsx') && !path.startsWith('components/ui/')) : [known(name)]
    for (const path of sources.sort()) {
      const controls = controlsOf(next.text(path))
      if (controls.length) print([`\n${path}  [${ledger.files[path].status}]`, ...controls.map(({ line, kind, words }) => `  [ ] ${String(line).padStart(4)}  ${kind}: ${words}`)])
    }
    return 0
  }
  if (command === 'portable') {
    const source = [...next.imports.keys()], imports = new Map(source.map((path) => [path, importsOf(path, withoutTypes(next.text(path)), (file) => next.files.has(file))]))
    const bound = new Map(source.map((path) => [path, boundTo(next.text(path))]))
    const rows = source.filter((path) => path.startsWith(values.under ?? 'lib/') && ledger.files[path]?.status !== 'backend-only').sort()
      .map((path) => [path, [...closure(imports, path)].filter((file) => bound.get(file)?.length)])
    const free = rows.filter(([, by]) => !by.length)
    print([`${free.length} of ${rows.length} modules reach nothing that is bound to a platform`, ...lines('Free', free.map(([path]) => path), 2000),
      ...lines('Bound', rows.filter(([, by]) => by.length).map(([path, by]) => `${path}   ${by.includes(path) ? bound.get(path).join(', ') : `through ${by[0]} (${bound.get(by[0]).join(', ')})${by.length > 1 ? ` and ${by.length - 1} more` : ''}`}`), 2000)])
    return 0
  }
  if (command === 'list') {
    const entries = Object.entries(values.surfaces ? ledger.surfaces : ledger.files)
    print(entries.filter(([key, entry]) => (!values.status || entry.status === values.status) && (!values.under || key.includes(values.under))).map(([key, entry]) => `${entry.status.padEnd(13)}${isDefault(entry) ? 'rule ' : '     '}${key}`))
    return 0
  }
  throw new Error(`Unknown command "${command}". Try help.`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { process.exitCode = run(process.argv.slice(2), { root: resolve(dirname(fileURLToPath(import.meta.url)), '../..') }) } catch (error) { console.error(error.message); process.exitCode = 2 }
}

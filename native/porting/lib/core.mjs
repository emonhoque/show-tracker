// The ledger itself: a picture of the PWA at one commit (snapshot), and the decisions kept beside it (ledger).
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { STATUSES, classify, groupOf, outside } from './rules.mjs'
import { importsOf, linksOf, matchRoute, nativeRouteOf, redirectsOf, routeOf, showAddress, surfacesOf } from './scan.mjs'

const TEXT = /\.(tsx?|mjs|js|css|json|txt)$/
const SOURCE = /\.(tsx?|mjs|js)$/
/** Where Expo Router looks for the native screens. */
export const NATIVE_ROUTES = ['native/src/app/', 'native/app/']

/** Everything the ledger follows in the PWA at a commit. */
export function snapshot(repo, ref) {
  const commit = repo.commit(ref)
  const tree = repo.tree(commit)
  const files = new Map(), members = new Map(), left = new Map(), unaccounted = []
  const own = [...tree.keys()].filter((path) => !path.endsWith('/'))
  const texts = repo.read(own.filter((path) => TEXT.test(path) && !outside(path) && !groupOf(path)).map((path) => tree.get(path)))
  const text = (path) => texts.get(tree.get(path)) ?? ''
  for (const path of own) {
    const reason = outside(path)
    if (reason) { left.set(reason, (left.get(reason) ?? 0) + 1); continue }
    const key = groupOf(path) ?? path
    if (key !== path) members.set(key, (members.get(key) ?? 0) + 1)
    if (files.has(key)) continue
    const found = classify(key, text(path))
    if (!found) { unaccounted.push(path); continue }
    files.set(key, { id: tree.get(key), ...found })
  }
  const sources = [...files.keys()].filter((path) => SOURCE.test(path))
  const imports = new Map(sources.map((path) => [path, importsOf(path, text(path), (file) => files.has(file))]))

  // Surfaces: what a member can open. The development catalogue has none.
  const surfaces = new Map(), routes = new Map()
  const shown = sources.filter((path) => files.get(path).rule !== 'ui-kit')
  for (const path of shown) {
    const route = routeOf(path)
    if (route) { routes.set(route, path); surfaces.set(`route:${route}`, path) }
    else if (/^app\/(?!api\/).*\/route\.ts$/.test(path)) surfaces.set(`handler:/${path.slice(4).replace(/\/route\.ts$/, '')}`, path)
    for (const key of surfacesOf(path, text(path))) surfaces.set(key, path)
  }
  if (files.has('next.config.ts')) for (const { from } of redirectsOf(text('next.config.ts'))) surfaces.set(`redirect:${from}`, 'next.config.ts')
  const links = shown.flatMap((path) => linksOf(text(path)).map((link) => ({ ...link, path })))
  return { commit, files, members, left, unaccounted, imports, surfaces, routes, links, text }
}

export const emptyLedger = () => ({ version: 1, baseline: null, files: {}, surfaces: {}, addresses: {} })
export const isDefault = (entry) => !entry.reconciled
const without = (entry, ...names) => Object.fromEntries(Object.entries(entry).filter(([name]) => !names.includes(name)))
const today = () => new Date().toISOString().slice(0, 10)
const surfaceFile = (key) => (/^(dialog|menu|switcher|tabs?):/.test(key) ? key.replace(/^\w+:/, '').split('#')[0] : null)

/** Follow the PWA to another commit. Decisions are kept, moved with a renamed file, and marked `gone` when their source is deleted. */
export function follow(ledger, repo, next, ref) {
  const before = ledger.baseline?.commit ?? null
  const changes = before && before !== next.commit ? repo.changes(before, next.commit) : []
  const files = { ...ledger.files }, surfaces = { ...ledger.surfaces }
  const report = { from: before, to: next.commit, added: [], modified: [], renamed: [], deleted: [], gone: [], reclassified: [] }

  for (const { kind, from, path } of changes) {
    if (kind !== 'renamed') continue
    const old = groupOf(from) ?? from, now = groupOf(path) ?? path
    if (old === now || !files[old] || !next.files.has(now) || next.files.has(old)) continue
    report.renamed.push({ from: old, to: now })
    files[now] ??= files[old]
    delete files[old]
    for (const key of Object.keys(surfaces)) {
      const moved = surfaceFile(key) === old ? key.replace(old, () => now) : null
      if (moved && next.surfaces.has(moved)) { surfaces[moved] ??= surfaces[key]; delete surfaces[key] }
    }
    // A moved page is the same screen at another address: its decisions go along, and say where they came from.
    const [was, is] = [routeOf(old), routeOf(now)]
    if (was && is && was !== is && surfaces[`route:${was}`] && !next.surfaces.has(`route:${was}`)) {
      surfaces[`route:${is}`] ??= { ...surfaces[`route:${was}`], ...(isDefault(surfaces[`route:${was}`]) ? {} : { movedFrom: was }) }
      delete surfaces[`route:${was}`]
    }
  }
  const moved = new Set(report.renamed.map(({ to }) => to))
  for (const [path, found] of next.files) {
    const entry = files[path]
    if (!entry) { files[path] = { status: found.status, rule: found.rule }; if (!moved.has(path)) report.added.push(path) }
    else if (isDefault(entry) && (entry.status !== found.status || entry.rule !== found.rule)) { files[path] = { status: found.status, rule: found.rule }; report.reclassified.push(path) }
    else if (entry.gone) files[path] = without(entry, 'gone')
  }
  const touched = new Set(changes.flatMap(({ kind, path }) => (kind === 'modified' || kind === 'renamed' || groupOf(path) ? [groupOf(path) ?? path] : [])))
  report.modified = [...touched].filter((path) => next.files.has(path) && !report.added.includes(path)).sort()
  for (const path of Object.keys(files)) {
    if (next.files.has(path)) continue
    if (isDefault(files[path])) { delete files[path]; report.deleted.push(path) }
    else if (!files[path].gone) { files[path] = { ...files[path], gone: next.commit }; report.gone.push(path) }
  }
  report.surfaces = { added: [], deleted: [], gone: [] }
  for (const key of next.surfaces.keys()) {
    if (!surfaces[key]) { surfaces[key] = { status: 'pending' }; report.surfaces.added.push(key) }
    else if (surfaces[key].gone) surfaces[key] = without(surfaces[key], 'gone')
  }
  for (const key of Object.keys(surfaces)) {
    if (next.surfaces.has(key)) continue
    if (isDefault(surfaces[key])) { delete surfaces[key]; report.surfaces.deleted.push(key) }
    else if (!surfaces[key].gone) { surfaces[key] = { ...surfaces[key], gone: next.commit }; report.surfaces.gone.push(key) }
  }
  return { ledger: { ...ledger, baseline: { commit: next.commit, ref }, files, surfaces }, report }
}

/** Record a decision. The source commit, its content id and the date are filled in here, never typed. */
export function decide(ledger, kind, key, fields, next) {
  const entry = ledger[kind][key]
  if (!entry) throw new Error(`The ledger has no ${kind === 'files' ? 'file' : 'surface'} "${key}"`)
  if (fields.status && !STATUSES[fields.status]) throw new Error(`Unknown status "${fields.status}". One of: ${Object.keys(STATUSES).join(', ')}`)
  const merged = { ...without(entry, 'rule'), ...fields, reconciled: today() }
  if (!entry.gone) merged.source = kind === 'files' ? { commit: next.commit, id: next.files.get(key).id } : { commit: next.commit }
  for (const [name, value] of Object.entries(merged)) if (value === '' || (Array.isArray(value) && !value.length)) delete merged[name]
  return { ...ledger, [kind]: { ...ledger[kind], [key]: merged } }
}

/** Every file a source reaches through imports. */
export function closure(imports, start) {
  const seen = new Set([start]), queue = [start]
  for (let path; (path = queue.pop()); ) for (const next of imports.get(path) ?? []) if (!seen.has(next)) { seen.add(next); queue.push(next) }
  return seen
}

/**
 * Entries somebody decided on whose source has changed since, and the converted files that lean on them.
 * A change asks for a look, not for another conversion: `reconcile` closes it.
 */
export function drift(ledger, repo, next) {
  const changed = new Map()
  for (const [path, entry] of Object.entries(ledger.files)) {
    if (!isDefault(entry) && !entry.gone && entry.source && next.files.has(path) && next.files.get(path).id !== entry.source.id) changed.set(path, entry)
  }
  const trees = new Map()
  const idsAt = (commit) => { if (!trees.has(commit)) trees.set(commit, repo.has(commit) ? repo.tree(commit) : null); return trees.get(commit) }
  // A converted file whose own text is unchanged, but that imports something changed since it was converted.
  const leaning = []
  for (const [path, entry] of Object.entries(ledger.files)) {
    if (!STATUSES[entry.status]?.converted || entry.gone || !entry.source) continue
    const then = idsAt(entry.source.commit)
    const causes = then ? (next.imports.get(path) ?? []).filter((file) => then.get(file) !== next.files.get(file).id) : []
    if (causes.length) leaning.push({ path, native: entry.native ?? [], causes })
  }
  // A surface is checked against every file its source reaches.
  const surfaces = [], unknown = new Set()
  for (const [key, entry] of Object.entries(ledger.surfaces)) {
    if (isDefault(entry) || entry.gone || !entry.source) continue
    const then = idsAt(entry.source.commit)
    if (!then) { unknown.add(entry.source.commit); continue }
    const causes = [...closure(next.imports, next.surfaces.get(key))].filter((file) => next.files.has(file) && then.get(file) !== next.files.get(file).id)
    if (causes.length) surfaces.push({ key, causes })
  }
  return { changed: [...changed].map(([path, entry]) => ({ path, status: entry.status, native: entry.native ?? [], since: entry.source.commit })), leaning, surfaces, unknown: [...unknown] }
}

/** Addresses the code leads to that no route answers, and pages nothing leads to by a written-out link. */
export function navigation(next, acknowledged = {}) {
  const routes = [...next.routes.keys()]
  const handlers = [...next.surfaces.keys()].filter((key) => key.startsWith('handler:')).map((key) => key.slice(8))
  const redirects = [...next.surfaces.keys()].filter((key) => key.startsWith('redirect:')).map((key) => key.slice(9).replace(/:path\*$/, '[...rest]'))
  const reached = new Map(), unresolved = new Map()
  for (const { address, sure, path, line } of next.links) {
    const route = matchRoute(address, routes)
    if (route) { if (!reached.has(route)) reached.set(route, new Set()); reached.get(route).add(path); continue }
    if (!sure || matchRoute(address, [...handlers, ...redirects])) continue
    const shown = showAddress(address)
    if (!acknowledged[shown]) unresolved.set(shown, [...(unresolved.get(shown) ?? []), `${path}:${line}`])
  }
  return { reached, unresolved, unlinked: routes.filter((route) => !reached.has(route)).sort() }
}

const walk = (dir) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
  entry.name === 'node_modules' || entry.name.startsWith('.') ? [] : entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)]) : [])

/** The screens the native app has now, and its links that open none of them. */
export function nativeNavigation(root) {
  const base = NATIVE_ROUTES.find((dir) => existsSync(join(root, dir)))
  const files = walk(join(root, 'native')).map((file) => file.slice(root.length + 1).replaceAll('\\', '/')).filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
  const routes = base ? files.flatMap((file) => nativeRouteOf(file, base) ?? []) : []
  const broken = files.flatMap((path) => linksOf(readFileSync(join(root, path), 'utf8')).filter(({ address, sure }) => sure && !matchRoute(address, routes)).map(({ address, line }) => `${showAddress(address)} (${path}:${line})`))
  return { routes, broken, files }
}

/** Problems that make the ledger wrong (errors) and things waiting for a person (reviews). */
export function check(ledger, repo, next, root) {
  const errors = [], reviews = []
  const on = (path) => existsSync(join(root, path))
  for (const path of next.unaccounted) errors.push(`${path}: no rule in porting/lib/rules.mjs names this file`)
  for (const path of next.files.keys()) if (!ledger.files[path]) errors.push(`${path}: in the baseline, not in the ledger (run update)`)
  for (const key of next.surfaces.keys()) if (!ledger.surfaces[key]) errors.push(`${key}: in the baseline, not in the ledger (run update)`)
  for (const [kind, known] of [['files', next.files], ['surfaces', next.surfaces]]) {
    for (const [key, entry] of Object.entries(ledger[kind])) {
      const status = STATUSES[entry.status]
      if (!status) { errors.push(`${key}: unknown status "${entry.status}"`); continue }
      if (entry.gone) { reviews.push(`${key}: deleted in the PWA, still ${entry.status} here${entry.native ? ` with ${entry.native.join(', ')}` : ''}`); continue }
      if (!known.has(key)) { errors.push(`${key}: in the ledger, not in the baseline (run update)`); continue }
      if (isDefault(entry)) {
        if (kind === 'files' && !entry.rule) errors.push(`${key}: neither a rule nor a reconciliation date`)
        if (kind === 'surfaces' && entry.status !== 'pending') errors.push(`${key}: a surface changes status only through the surface command`)
        if (status.converted) errors.push(`${key}: ${entry.status} without a reconciliation`)
        continue
      }
      for (const need of status.needs ?? []) if (!entry[need]) errors.push(`${key}: ${entry.status} needs "${need}"`)
      for (const file of [...(entry.native ?? []), ...(entry.evidence ?? []).filter((item) => item.startsWith('native/'))]) {
        if (!file.startsWith('native/')) errors.push(`${key}: "${file}" is not inside native/`)
        else if (!on(file)) errors.push(`${key}: ${file} does not exist`)
      }
      if (kind === 'surfaces' && entry.status === 'verified' && !STATUSES[ledger.files[known.get(key)]?.status]?.converted) errors.push(`${key}: verified, but its source ${known.get(key)} is not converted`)
      // Native code changed after it was verified: the evidence is about something else now.
      if (entry.status === 'verified' && entry.native && entry.verifiedAt && entry.native.every(on)) {
        const changed = !repo.has(entry.verifiedAt) || repo.dirty(entry.native) || repo.changes(entry.verifiedAt, 'HEAD').some(({ path, from }) => entry.native.includes(path) || entry.native.includes(from))
        if (changed) reviews.push(`${key}: its native code changed after it was verified (or that commit is not in this clone)`)
      }
    }
  }
  const moved = drift(ledger, repo, next)
  for (const { path, native } of moved.changed) reviews.push(`${path}: changed in the PWA since it was reconciled${native.length ? `; look at ${native.join(', ')}` : ''}`)
  for (const { path, native, causes } of moved.leaning) reviews.push(`${path}: uses changed ${causes.join(', ')}${native.length ? `; look at ${native.join(', ')}` : ''}`)
  for (const { key, causes } of moved.surfaces) reviews.push(`${key}: ${causes.length} of its files changed since it was reconciled (${causes.slice(0, 3).join(', ')}${causes.length > 3 ? ', …' : ''})`)
  for (const commit of moved.unknown) reviews.push(`commit ${commit} is not in this clone: surfaces reconciled there cannot be compared`)
  for (const [address, places] of navigation(next, ledger.addresses).unresolved) errors.push(`${address}: no route answers this address (${places.slice(0, 2).join(', ')}); fix the rule or run acknowledge`)
  const native = nativeNavigation(root)
  for (const link of native.broken) errors.push(`native link opens no screen: ${link}`)
  return { errors, reviews }
}

/** Numbers for the report. */
export function progress(ledger) {
  const count = (entries) => {
    const out = Object.fromEntries(Object.keys(STATUSES).map((status) => [status, { total: 0, byRule: 0 }]))
    for (const entry of entries) if (!entry.gone) { out[entry.status].total++; if (isDefault(entry)) out[entry.status].byRule++ }
    return out
  }
  const surfaces = Object.entries(ledger.surfaces)
  const kinds = {}
  for (const [key, entry] of surfaces) {
    if (entry.gone) continue
    const kind = key.split(':')[0]
    kinds[kind] ??= { total: 0, verified: 0, decided: 0 }
    kinds[kind].total++
    if (entry.status === 'verified') kinds[kind].verified++
    if (!isDefault(entry)) kinds[kind].decided++
  }
  return { files: count(Object.values(ledger.files)), surfaces: count(Object.values(ledger.surfaces)), kinds }
}

/** One entry on a line: two branches that decide on different files merge without a conflict. */
export function serialize(ledger) {
  const block = (entries) => {
    const keys = Object.keys(entries).sort()
    return keys.length ? `{\n${keys.map((key) => `    ${JSON.stringify(key)}: ${JSON.stringify(entries[key])}`).join(',\n')}\n  }` : '{}'
  }
  return `{\n  "version": ${ledger.version},\n  "baseline": ${JSON.stringify(ledger.baseline)},\n  "files": ${block(ledger.files)},\n  "surfaces": ${block(ledger.surfaces)},\n  "addresses": ${block(ledger.addresses)}\n}\n`
}

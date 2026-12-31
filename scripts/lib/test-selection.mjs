// Which checks a change needs. One set of rules for the local command (scripts/test.mjs) and for CI
// (`node scripts/test.mjs ci-plan`), so both can agree. It fails safe: a path no rule names, a missing comparison or any doubt selects everything.
//
//   trivial    prose only, or a change proven to touch nothing but comments and visible JSX text: types, lint, fast tests
//   standard   application code, styles, assets and tests: adds the database tests, and the production build unless
//              only tests changed
//   high       authentication, authorization, database, APIs, dependencies, configuration, CI, demo routing, and anything
//              without a rule: everything, including the real-Auth suite
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'

export const LEVELS = ['trivial', 'standard', 'high']

/** First match wins, so the exceptions come before the folders that contain them. */
export const RULES = [
  ['high', /^supabase\//, 'database, migrations and Auth configuration'],
  ['high', /^\.github\//, 'continuous integration'],
  ['trivial', /^[^]*\.md$/, 'prose'],
  ['trivial', /^LICENSE$/, 'licence text'],
  ['high', /^proxy\.ts$/, 'the session proxy'],
  ['high', /^app\/(api|auth)\//, 'server routes and authentication pages'],
  ['high', /(^|\/)(route|([a-z]+-)*actions)\.tsx?$/, 'server routes and actions'],
  ['high', /^lib\/(auth|supabase|demo)\//, 'sessions, database clients and demo isolation'],
  ['high', /^lib\/[^]*\.server\.ts$/, 'server-only code with elevated access'],
  ['high', /^lib\/(admin|cron-auth|username-gate)\.ts$/, 'authorization'],
  // Found by tests/infrastructure/test-selection.test.mjs, which fails when another file starts using the service role.
  ['high', /^lib\/(badges|attendance-selection|achievements\/reconcile)\.ts$/, 'uses the service role'],
  ['high', /^lib\/(api-schemas|blob-paths|blob-store|entity-schemas|image-file|image-upload|request-input|series-schemas|ticket-schemas|validation)\.ts$/, 'input validation and upload controls'],
  ['high', /^public\/sw\.js$/, 'the service worker decides what a browser keeps'],
  ['high', /^tests\/(auth|db|helpers|infrastructure|local-auth)\//, 'security checks, safety nets, shared test code and the tests of this selection'],
  // V2.1 housekeeping (DEC-633): the only scripts classified below high. Each reads and writes local files only (no credential, database,
  // Auth or network), and each is checked by its own test. Every other path under scripts/ still has no rule and stays high
  // (scripts/update-version.mjs rewrites public/sw.js and runs git, so it is among them).
  ['standard', /^scripts\/(generate-brand-assets|generate-achievement-art)\.mjs$/, 'local asset generators with their own checks'],
  ['standard', /^scripts\/lib\/file-seconds-reporter\.mjs$/, 'a timing reporter for test runs'],
  ['standard', /^(app|components|lib|public|demo|tests)\//, 'application code, assets and tests'],
]

/** @returns {{ level: string, reason: string }} */
export function classifyPath(path) {
  const rule = RULES.find(([, pattern]) => pattern.test(path))
  return rule ? { level: rule[0], reason: rule[2] } : { level: 'high', reason: 'no rule names this path' }
}

// The medal pictures are drawn again only when something they are made from changes (DEC-1112), also for a release: the drawing
// and its catalogue, the script and its loader, the stored pictures, and the versions of the drawing library. A test follows
// the script's imports and fails when one of them is not named here.
export const ART_INPUTS = /^(lib\/achievements\/(medal-svg|medal-assets|artwork|catalogue)\.ts$|scripts\/generate-achievement-art\.mjs$|tests\/helpers\/app\/load-app-typescript\.mjs$|public\/achievements\/medals\/)/
const DEPENDENCIES = /^(package|package-lock)\.json$/

/** The installed versions of the drawing library and its native parts, from the text of a lock file. */
export function drawingVersions(lock) {
  const packages = Object.entries(JSON.parse(lock).packages)
  const found = packages.filter(([name]) => /(^|\/)node_modules\/(sharp|@img\/[^/]+)$/.test(name)).map(([name, info]) => `${name}@${info.version}`)
  if (!found.length) throw new Error('the lock file names no drawing library')
  return found.sort().join('\n')
}

/** Whether the artwork check is owed. In doubt it is: an unknown change, or a dependency change nobody compared. */
const artOwed = (paths, drawingChanged) => !paths?.length || paths.some((p) => ART_INPUTS.test(p)) || (paths.some((p) => DEPENDENCIES.test(p)) && drawingChanged())
const DEMO = /^(demo|lib\/demo|tests\/demo)\//

/** The full selection, with why it was made. */
export function everything(reason) {
  return { level: 'high', reasons: [reason], suites: { fast: true, db: true, build: true, art: true, auth: true, demo: true } }
}

/**
 * What CI runs for one GitHub event. Only a pull request whose comparison can be read is ever narrowed.
 * @param {string | undefined} name the event name (`GITHUB_EVENT_NAME`)
 * @param {any} event the event payload
 * @param {(base: string) => Promise<{ paths: string[], wordingOnly: (path: string) => boolean, drawingChanged?: () => boolean }>} changes
 */
export async function selectForEvent(name, event, changes) {
  if (name === 'workflow_dispatch') return everything('a manual run is the full suite')
  if (name === 'push') return everything('a push to main is a release')
  if (name !== 'pull_request') return everything('no rule narrows this kind of event')
  const base = event?.pull_request?.base?.sha
  const branch = event?.pull_request?.head?.ref
  if (!/^[0-9a-f]{40}$/.test(base) || typeof branch !== 'string' || !branch) return everything('the event names no comparison commit or no branch')
  const release = /release/i.test(branch)
  let found
  try { found = await changes(base) } catch (error) {
    if (release) return everything('a release branch always runs everything')
    throw error
  }
  const { paths, wordingOnly, drawingChanged } = found
  return selectSuites(paths, { release, wordingOnly, drawingChanged })
}

/**
 * @param {string[] | null} paths changed paths (both sides of a rename), or null when they could not be determined
 * @param {{ release?: boolean, wordingOnly?: (path: string) => boolean, drawingChanged?: () => boolean }} [options] `release`: a
 *   release candidate. `wordingOnly`: proves that a standard file changed in comments or visible text only. `drawingChanged`:
 *   whether the versions of the drawing library differ; without an answer they do.
 */
export function selectSuites(paths, { release = false, wordingOnly = () => false, drawingChanged = () => true } = {}) {
  if (release) {
    const all = everything('a release candidate runs everything; the artwork check only when what it is drawn from changed')
    return { ...all, suites: { ...all.suites, art: artOwed(paths, drawingChanged) } }
  }
  if (!paths) return everything('the changed files could not be determined')
  if (!paths.length) return everything('no changed file was found')
  let level = 'trivial'
  const reasons = []
  for (const path of paths) {
    let found = classifyPath(path)
    if (found.level === 'standard' && wordingOnly(path)) found = { level: 'trivial', reason: 'comments or visible text only' }
    reasons.push(`${found.level.padEnd(8)} ${path} (${found.reason})`)
    if (LEVELS.indexOf(found.level) > LEVELS.indexOf(level)) level = found.level
  }
  const high = level === 'high'
  return {
    level, reasons,
    suites: {
      fast: true, db: level !== 'trivial',
      // A change to tests alone cannot change what is built.
      build: high || (level === 'standard' && paths.some((p) => !/^tests\/|\.md$/.test(p))),
      art: artOwed(paths, drawingChanged), auth: high, demo: high || paths.some((p) => DEMO.test(p)),
    },
  }
}

/**
 * True only when two versions of a script parse to the same program apart from comments, white space between tokens and the
 * text between JSX tags. Attributes and string literals count as code.
 * @param {typeof import('typescript')} ts
 */
export function sameExceptWording(ts, before, after, path) {
  if (!/\.(tsx?|mjs)$/.test(path)) return false
  const shape = (text) => {
    const kind = path.endsWith('x') ? ts.ScriptKind.TSX : path.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.JS
    const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, kind)
    if (file.parseDiagnostics?.length) return null
    const out = []
    // A directive written as a comment changes what the compiler, linter or bundler does.
    for (const [directive] of text.matchAll(/@ts-[a-z-]+[^\n]*|eslint-[a-z-]+[^\n]*|@jsx[^\n]*|[#@]__[A-Z_]+__|webpack[A-Z][^\n]*|\/\/\/[^\n]*/g)) out.push(directive)
    const visit = (node) => {
      if (ts.isJsxText(node)) { if (!node.containsOnlyTriviaWhiteSpaces) out.push('text'); return }
      const children = node.getChildren(file)
      out.push(children.length ? `(${node.kind}` : `${node.kind} ${node.getText(file)}`)
      for (const child of children) if (child.kind < ts.SyntaxKind.FirstJSDocNode || child.kind > ts.SyntaxKind.LastJSDocNode) visit(child)
      if (children.length) out.push(')')
    }
    visit(file)
    return out.join('\n')
  }
  const first = shape(before)
  return first !== null && first === shape(after)
}

// ---- Which test files need a database ------------------------------------------------------------------------------------

/** Every test file that npm test runs, relative to the repository and in a stable order. */
export function testFiles(root) {
  return readdirSync(join(root, 'tests'), { recursive: true }).map((file) => `tests/${file.split(sep).join('/')}`).filter((file) => file.endsWith('.test.mjs')).sort()
}

/** A test belongs to the database suite when it, or anything it imports, loads PGlite. Nothing has to be registered. */
export function needsDatabase(root, file, seen = new Set()) {
  const path = resolve(root, file)
  if (seen.has(path) || !existsSync(path)) return false
  seen.add(path)
  const text = readFileSync(path, 'utf8')
  for (const [, specifier] of text.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)['"]([^'"\n]+)['"]/g)) {
    if (specifier.startsWith('@electric-sql/pglite')) return true
    if (/^\.\.?\/[^]*\.mjs$/.test(specifier) && needsDatabase(root, relative(root, resolve(dirname(path), specifier)), seen)) return true
  }
  return false
}

/**
 * The tests that read folders of the source instead of one file: rules for every route, page, component or migration. They name no
 * changed file, so the development loop adds them by this property. The ones that need a database stay with the complete run.
 */
export function sourceWideTests(root) {
  return testFiles(root).filter((file) => /\breaddirSync\b|\bls-files\b/.test(readFileSync(join(root, file), 'utf8')) && !needsDatabase(root, file))
}

export function suiteFiles(root) {
  const files = testFiles(root)
  const db = files.filter((file) => needsDatabase(root, file))
  return { fast: files.filter((file) => !db.includes(file)), db }
}

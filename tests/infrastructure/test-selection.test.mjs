// Which checks a change needs (scripts/lib/test-selection.mjs), used by `npm run test:changed`. Choosing too few is the dangerous
// mistake, so most of this is about what must never be classified lower.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { ART_INPUTS, classifyPath, drawingVersions, sameExceptWording, selectForEvent, selectSuites, sourceWideTests, suiteFiles, testFiles } from '../../scripts/lib/test-selection.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 1e8 }).split('\0').filter(Boolean)
const on = (selection) => Object.keys(selection.suites).filter((name) => selection.suites[name])
const ALL = ['fast', 'db', 'build', 'art', 'auth', 'demo']

test('authentication, authorization, database, API, dependency, configuration and CI paths are always high risk', () => {
  for (const path of ['supabase/migrations/20261213120000_invitation_email_delivery.sql', 'supabase/README.md', 'supabase/config.toml', '.github/workflows/ci.yml',
    'proxy.ts', 'next.config.ts', 'vercel.json', 'package.json', 'package-lock.json', 'instrumentation.ts', 'app/api/shows/route.ts', 'app/auth/login/page.tsx',
    'app/auth/actions.ts', 'app/anything/new/route.ts', 'lib/auth/claims.ts', 'lib/supabase/server.ts', 'lib/demo/engine.ts', 'lib/admin.ts', 'lib/cron-auth.ts',
    'lib/admin-session.server.ts', 'lib/validation.ts', 'lib/request-input.ts', 'lib/api-schemas.ts', 'lib/image-file.ts', 'lib/image-upload.ts', 'lib/blob-paths.ts', 'lib/blob-store.ts', 'public/sw.js',
    'tests/infrastructure/ci-workflow.test.mjs', 'tests/infrastructure/test-selection.test.mjs', 'tests/auth/proxy-gates.test.mjs', 'tests/db/baseline.test.mjs', 'tests/helpers/database/synthetic-members.mjs', 'tests/local-auth/localreg.mjs', 'tests/helpers/env/test-env-guard.mjs', 'scripts/test.mjs', 'scripts/lib/test-selection.mjs']) {
    assert.equal(classifyPath(path).level, 'high', path)
    assert.deepEqual(on(selectSuites([path], { wordingOnly: () => true })), ALL.filter((name) => name !== 'art' || /^package/.test(path)), `${path}: no proof of wording lowers it`)
  }
})

test('scripts: only the explicitly named local generators and reporters are below high; everything else stays conservative', () => {
  const lower = {
    'scripts/generate-brand-assets.mjs': 'standard', 'scripts/generate-achievement-art.mjs': 'standard',
    'scripts/lib/file-seconds-reporter.mjs': 'standard', 'LICENSE': 'trivial',
  }
  for (const [path, level] of Object.entries(lower)) {
    assert.equal(classifyPath(path).level, level, path)
    // They are lowered because they hold no secret and reach no database, Auth or network: keep it true.
    if (path.startsWith('scripts/')) assert.doesNotMatch(readFileSync(join(root, path), 'utf8'), /service_role|SERVICE_ROLE|createSupabaseAdminClient|BLOB_READ_WRITE_TOKEN|\bfetch\(|supabase\.co|child_process/i, path)
  }
  // Authentication, security, database, migration, CI, upload and baseline tooling, test infrastructure and any script nobody classified.
  for (const path of ['scripts/backfill-badges.mjs', 'scripts/check-migration-history.mjs', 'scripts/generate-baseline.mjs', 'scripts/migration-pin.mjs',
    'scripts/production-identity-marker.mjs', 'scripts/verify-supabase-env.mjs', 'scripts/v1-import.mjs', 'scripts/v1-import-production.mjs', 'scripts/lib/v1-import/executors.mjs',
    'scripts/blob-standin.mjs', 'scripts/blob-standin-preload.mjs', 'scripts/email-templates.mjs', 'scripts/lib/email-template-files.mjs', 'scripts/lib/ci-checks.mjs',
    'scripts/lib/migration-lineage.mjs', 'scripts/lib/migration-function-bodies.mjs', 'scripts/lib/baseline-generator.mjs', 'scripts/lib/schema-equivalence/compare.mjs',
    'scripts/lib/test-selection.mjs', 'scripts/lib/test-weights.json', 'scripts/test.mjs', 'scripts/typecheck.mjs', 'scripts/update-version.mjs', 'scripts/a-script-nobody-classified.mjs',
    'gateway/calendar-feed/worker.mjs', '.gitignore', '.gitattributes', '.vercelignore', 'env.example', 'eslint.config.mjs']) {
    assert.equal(classifyPath(path).level, 'high', path)
  }
  // A lowered script still runs the fast and database suites and the build; it just does not owe real Auth or the browser demo.
  assert.deepEqual(on(selectSuites(['scripts/generate-brand-assets.mjs'])), ['fast', 'db', 'build'])
  assert.deepEqual(on(selectSuites(['scripts/generate-achievement-art.mjs'])), ['fast', 'db', 'build', 'art'])
})

test('every API route, server action and file that uses the service role or checks an administrator is high risk', () => {
  const privileged = tracked.filter((path) => /^(app|lib|components)\/.*\.tsx?$/.test(path) &&
    (/^app\/api\//.test(path) || /createSupabaseAdminClient|export async function require\w*Admin|^['"]use server['"]/m.test(readFileSync(join(root, path), 'utf8'))))
  assert.ok(privileged.length > 50)
  assert.deepEqual(privileged.filter((path) => classifyPath(path).level !== 'high'), [])
})

test('a path without a rule, an unknown change and an empty change select everything', () => {
  for (const path of ['Dockerfile', 'new-folder/file.ts', 'tsconfig.json', 'eslint.config.mjs', '.vercelignore']) assert.equal(classifyPath(path).level, 'high', path)
  for (const nothing of [null, []]) assert.deepEqual(on(selectSuites(nothing)), ALL)
})

test('prose needs no database, build, artwork check, demo check or Docker', () => {
  const selection = selectSuites(['README.md', 'CHANGELOG.md', 'tests/README.md'])
  assert.equal(selection.level, 'trivial')
  assert.deepEqual(on(selection), ['fast'])
})

test('application code adds the database tests and the build; tests alone need no build; artwork and demo follow their files', () => {
  assert.deepEqual(on(selectSuites(['components/ReleaseCard.tsx', 'README.md'])), ['fast', 'db', 'build'])
  assert.deepEqual(on(selectSuites(['tests/ui/route-states.test.mjs'])), ['fast', 'db'])
  assert.deepEqual(on(selectSuites(['lib/achievements/medal-svg.ts'])), ['fast', 'db', 'build', 'art'])
  assert.deepEqual(on(selectSuites(['demo/seed.mjs'])), ['fast', 'db', 'build', 'demo'])
})

test('one high-risk file among many makes the change high risk, and a release candidate runs everything but unchanged artwork', () => {
  assert.equal(selectSuites(['README.md', 'components/ReleaseCard.tsx', 'proxy.ts']).level, 'high')
  assert.deepEqual(on(selectSuites(['README.md'], { release: true })), ALL.filter((name) => name !== 'art'))
  assert.deepEqual(on(selectSuites(['lib/achievements/catalogue.ts'], { release: true })), ALL)
  for (const unknown of [null, []]) assert.deepEqual(on(selectSuites(unknown, { release: true })), ALL)
})

test('the artwork check runs when what the pictures are made from changes, and in doubt', () => {
  const art = (path, drawingChanged) => selectSuites([path], { drawingChanged }).suites.art
  for (const path of ['lib/achievements/medal-svg.ts', 'lib/achievements/medal-assets.ts', 'lib/achievements/artwork.ts', 'lib/achievements/catalogue.ts',
    'scripts/generate-achievement-art.mjs', 'tests/helpers/app/load-app-typescript.mjs', 'public/achievements/medals/v2/manifest.json']) assert.equal(art(path, () => false), true, path)
  for (const path of ['lib/achievements/reconcile.ts', 'supabase/config.toml', 'proxy.ts', 'public/assets/x.woff2']) assert.equal(art(path), false, path)
  // A dependency change owes it when the drawing library moved, or when nobody compared.
  assert.equal(art('package-lock.json', () => false), false)
  assert.equal(art('package-lock.json', () => true), true)
  assert.equal(art('package-lock.json'), true)
  const lock = readFileSync(join(root, 'package-lock.json'), 'utf8')
  assert.match(drawingVersions(lock), /node_modules\/sharp@\d/)
  assert.notEqual(drawingVersions(lock), drawingVersions(lock.replace(/("node_modules\/sharp": \{\s*"version": ")[^"]+/, '$10.0.0')))
  assert.throws(() => drawingVersions('{ "packages": {} }'))
})

test('every file the artwork script reads through its imports is named among the artwork inputs', () => {
  const seen = new Set(['scripts/generate-achievement-art.mjs'])
  const packages = new Set()
  for (const file of seen) {
    for (const [, specifier] of readFileSync(join(root, file), 'utf8').matchAll(/(?:^import(?: [^'\n]*?from)? |await import\()'([^'\n]+)'/gm)) {
      if (specifier.startsWith('node:')) continue
      if (!/^(\.|@\/)/.test(specifier)) { packages.add(specifier); continue }
      const path = specifier.startsWith('@/') ? specifier.slice(2) : new URL(specifier, `file:///${file}`).pathname.slice(1)
      seen.add(/\.[a-z]+$/.test(path) ? path : `${path}.ts`)
    }
  }
  assert.ok(seen.size > 4, [...seen].join())
  for (const file of seen) assert.match(file, ART_INPUTS)
  assert.deepEqual([...packages], ['sharp'])
})

test('wording is proven by comparing the parsed programs: comments and visible text may change, nothing else', () => {
  const same = (before, after, path = 'a.tsx') => sameExceptWording(ts, before, after, path)
  const page = (text, extra = '') => `// note\nexport function Page() {${extra}\n  return <p className="a">${text}</p>\n}\n`
  assert.ok(same(page('Your shows'), page('All your shows')))
  assert.ok(same(page('x'), page('x').replace('// note', '/* another note */')))
  for (const [what, after] of Object.entries({
    'an attribute': page('x').replace('"a"', '"b"'), 'an expression in the text': page('{secret}'), 'a new element': page('x<br />'),
    'a statement': page('x', ' track()'), 'a string': page("{'y'}"), 'removed text': page(''),
    'a lint directive': page('x').replace('// note', '// eslint-disable-next-line'), 'a type directive': page('x').replace('// note', '// @ts-nocheck'), 'broken code': page('<p'),
  })) assert.ok(!same(page('x'), after), what)
  assert.ok(!same('const a = "x"', 'const a = "y"', 'a.ts'), 'a string literal is code')
  assert.ok(!same('a { color: red }', '/* c */ a { color: red }', 'a.css'), 'only scripts can be proven')
  const wording = selectSuites(['app/(legal)/terms/page.tsx'], { wordingOnly: () => true })
  assert.deepEqual([wording.level, on(wording)], ['trivial', ['fast']])
})

test('the fast and database suites together are exactly npm test, and no fast test loads PGlite', () => {
  const { fast, db } = suiteFiles(root)
  assert.deepEqual([...fast, ...db].sort(), testFiles(root))
  assert.ok(db.includes('tests/db/baseline.test.mjs') && db.includes('tests/achievements/claimed-history.test.mjs') && db.includes('tests/demo/engine.test.mjs'))
  assert.match(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts.test, /"tests\/\*\*\/\*\.test\.mjs"$/, 'npm test stays the complete set')
  for (const file of fast) assert.doesNotMatch(readFileSync(join(root, file), 'utf8'), /^import .* from '@electric-sql\/pglite/m, file)
})

test('the development loop knows the rules for the whole source, which name no changed file', () => {
  const rules = sourceWideTests(root)
  for (const file of ['administration/active-member', 'auth/member-get', 'infrastructure/outbound-requests', 'infrastructure/route-names', 'profile/feature-visibility', 'shows-and-attendance/show-guests', 'ui/focus-indicator']) {
    assert.ok(rules.includes(`tests/${file}.test.mjs`), file)
  }
  const { db } = suiteFiles(root)
  assert.deepEqual(rules.filter((file) => db.includes(file)), [], 'the database tests stay with the complete run')
})

test('CI narrows only a pull request it can compare, and asks for that comparison only then', async () => {
  const sha = 'a'.repeat(40)
  const pull = (branch, base = sha) => ({ pull_request: { base: { sha: base }, head: { ref: branch } } })
  const asked = []
  const changes = async (base) => { asked.push(base); return { paths: ['README.md'], wordingOnly: () => false } }
  for (const [name, event] of [['push', {}], ['workflow_dispatch', {}], ['schedule', pull('preview/x')], [undefined, pull('preview/x')],
    ['pull_request', null], ['pull_request', {}], ['pull_request', pull('preview/x', 'main')], ['pull_request', pull('')]]) {
    assert.deepEqual(on(await selectForEvent(name, event, changes)), ALL, `${name} ${JSON.stringify(event)}`)
  }
  assert.deepEqual(asked, [], 'no comparison was needed')
  assert.deepEqual(on(await selectForEvent('pull_request', pull('preview/x'), changes)), ['fast'])
  assert.deepEqual(asked, [sha])
  assert.deepEqual(on(await selectForEvent('pull_request', pull('preview/release-2.1'), changes)), ALL.filter((name) => name !== 'art'), 'a release branch is compared only for the artwork')
  const unreadable = async () => { throw new Error('unknown commit') }
  assert.deepEqual(on(await selectForEvent('pull_request', pull('preview/release-2.1'), unreadable)), ALL)
  await assert.rejects(selectForEvent('pull_request', pull('preview/x'), async () => { throw new Error('unknown commit') }), 'the caller turns this into everything')
})

// The importer can be retired with its own files and nothing else: no maintained script, test, helper or application module uses it.
// This check belongs to the importer and leaves with it.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = new URL('../../', import.meta.url)
const IMPORTER = [
  /^scripts\/lib\/v1-import\//, /^scripts\/v1-import(-production)?\.mjs$/, /^scripts\/production-identity-marker\.mjs$/,
  /^tests\/import\//, /^tests\/local-auth\/import-[a-z-]+\.mjs$/, /^tests\/helpers\/database\/faulty-session\.mjs$/, /^tests\/helpers\/fixtures\/v1-snapshot\.mjs$/,
]
const own = (path) => IMPORTER.some((rule) => rule.test(path))

test('only the importer and its own tests import the importer', () => {
  const files = execFileSync('git', ['ls-files', '-z', '--', '*.mjs', '*.js', '*.ts', '*.tsx'], { cwd: fileURLToPath(root), encoding: 'utf8', maxBuffer: 1e8 }).split('\0').filter(Boolean)
  for (const rule of IMPORTER) assert.ok(files.some((path) => rule.test(path)), `${rule} names something`)
  const users = files.filter((path) => !own(path)).filter((path) =>
    [...readFileSync(new URL(path, root), 'utf8').matchAll(/\b(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"\n]+)['"]/g)]
      .some(([, specifier]) => own(decodeURIComponent(new URL(specifier, new URL(path, root)).href.slice(root.href.length)))))
  assert.deepEqual(users, [])
})

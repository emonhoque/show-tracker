// FT-0354: signing out ends this device only. Auth's default scope is 'global' and signs the member out everywhere, so every
// call in the application must name its scope. The real-Auth suite (LR-110) proves a second session survives.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

const roots = ['app', 'lib', 'components']
const files = []
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) walk(path)
    else if (/\.(ts|tsx)$/.test(name)) files.push(path)
  }
}
for (const root of roots) walk(root)

test('every auth.signOut call names its scope, and none asks for the global default', () => {
  const calls = []
  for (const file of files) {
    const text = readFileSync(file, 'utf8')
    for (const match of text.matchAll(/\.auth\.signOut\(([^)]*)\)/g)) calls.push({ file, argument: match[1].trim() })
  }
  assert.ok(calls.length >= 6, 'the application has sign-out calls to check')
  for (const { file, argument } of calls) {
    assert.match(argument, /scope:\s*'local'/, `${file}: signOut must pass { scope: 'local' }, found "${argument}"`)
  }
})

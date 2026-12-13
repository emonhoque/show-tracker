// FC-050 O-1: demo:check --full keeps each server's output and fails on the blocking patterns of the update procedure's
// "Server output review". These are the patterns; demo/check.mjs applies them to the captured logs.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { reviewServerOutput } from '../../demo/server-output.mjs'

test('each blocking pattern of the server output review is a finding, with its line', () => {
  const blocking = [
    ' ⨯ Error: failed to get redirect response TypeError: Network access is disabled in Demo Mode',
    'Error: failed to forward action response',
    'TypeError: Network access is disabled in Demo Mode',
    'Error: Demo snapshot format is not supported by this build',
    'Error: Demo journal: show_tickets has no primary key',
    'Error: DEMO_SESSION_SECRET is not configured',
    'Error: The demo database is not part of this build',
    'Unhandled Rejection: boom',
    'uncaughtException: boom',
    ' ⨯ [Error: something failed] { digest: "123" }',
    '    at fetch (D:/app/.next/server/chunks/ssr/lib_demo_network-guard.js:24:15)',
    '    at async Promise.all (index 0)',
    'GET /api/shows 500 Internal Server Error',
  ]
  for (const line of blocking) {
    const findings = reviewServerOutput(`▲ Next.js 16.5.0\n${line}\n✓ Ready in 300ms`)
    assert.equal(findings.length, 1, line)
    assert.equal(findings[0].line, 2)
    assert.equal(findings[0].text, line.trim())
    assert.ok(findings[0].meaning)
  }
})

test('a clean start and the expected warnings are not findings', () => {
  const clean = [
    '▲ Next.js 16.5.0',
    '- Local:         http://localhost:3329',
    '✓ Starting...',
    '✓ Ready in 412ms',
    ' ⚠ metadataBase property in metadata export is not set for resolving social open graph or twitter images, using "http://localhost:3329"',
    ' ⚠ Warning: Next.js inferred your workspace root, but it may not be correct. To silence this warning, set outputFileTracingRoot',
    'Demo snapshot: 4 migrations, 10 accounts, 36 shows, 113 RSVPs, 112 badges; anchor 2026-12-13; 5.8 MB; 8073 ms',
    '',
  ].join('\r\n')
  assert.deepEqual(reviewServerOutput(clean), [])
})

test('demo:check --full keeps the servers\' output in a new folder, reviews it and fails on a finding', () => {
  const check = readFileSync(new URL('../../demo/check.mjs', import.meta.url), 'utf8')
  assert.doesNotMatch(check, /stdio: 'ignore'/, 'the servers\' output is no longer discarded')
  assert.match(check, /server-\$\{index \+ 1\}\.log/)
  assert.match(check, /\.evidence-protected/, 'never writes inside sealed evidence')
  assert.match(check, /new or empty --out folder/)
  assert.match(check, /reviewServerOutput\(readFileSync\(path, 'utf8'\)\)/)
  assert.match(check, /failed at: Server output review/)
  // The procedure document names the same patterns; the module's list is checked against its wording here.
  const patterns = readFileSync(new URL('../../demo/server-output.mjs', import.meta.url), 'utf8')
  for (const phrase of ['failed to get redirect response', 'failed to forward action response', 'Network access is disabled in Demo Mode', 'Demo snapshot format is not supported', 'metadataBase', 'outputFileTracingRoot']) {
    assert.ok(patterns.includes(phrase), phrase)
  }
})

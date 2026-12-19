// FT-0338: the copied diagnostics are built only from coarse device and build facts.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { formatDiagnostics } = await import('../../lib/diagnostics.ts')
const info = {
  version: '2.1.3', mode: 'installed app', platform: 'ios', online: true, serviceWorker: 'active',
  offline: { saving: 'on', shows: 7, lastSuccessAt: '2026-12-19T12:00:00.000Z', lastOutcome: 'saved' },
  theme: 'prism', appearance: 'dark', timeZone: 'America/New_York', language: 'en-US', viewport: '390x844', storageUsedMb: 12, generatedAt: '2026-12-19T12:05:00.000Z',
}

test('diagnostics list the version, mode, offline state and device facts, one per line', () => {
  const text = formatDiagnostics(info)
  for (const expected of ['Version: 2.1.3', 'Running as: installed app', 'Saved shows: 7', 'Last successful offline sync: 2026-12-19T12:00:00.000Z', 'Viewport: 390x844']) assert.ok(text.includes(expected), expected)
  assert.equal(formatDiagnostics({ ...info, theme: null, offline: { ...info.offline, lastSuccessAt: null } }).includes('Theme: unknown'), true)
})

test('the diagnostics source reads no account, address, token or request detail', () => {
  const source = readFileSync(new URL('../../components/settings/AppInfoSettings.tsx', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /userAgent|location\.(href|pathname|search)|document\.cookie|localStorage|fetch\(|profile/)
})

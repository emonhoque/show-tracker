// WS-R acceptance 7: the platform glyphs in Edit Artist's Streaming profiles are bare SVGs, so the stylesheet must size them.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

test('the Streaming profiles glyphs share one fixed square size and cannot grow with the row', () => {
  const css = readFileSync(new URL('../../components/detail/detail.css', import.meta.url), 'utf8')
  const rule = css.match(/\.streaming-profiles-name svg \{([^}]*)\}/)?.[1] ?? ''
  assert.match(rule, /width: 1\.25rem/)
  assert.match(rule, /height: 1\.25rem/)
  assert.match(rule, /flex: none/)
})

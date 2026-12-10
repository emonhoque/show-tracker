// VIS-D-DLG (Phase 9, WP-08): the dropzone's visually hidden file input must be anchored inside its own label.
// Unanchored, `sr-only` (position: absolute) resolves against the dialog shell, and focusing the input with the keyboard
// scrolled the overflow-hidden dialog by hundreds of pixels (header gone, blank gap under the footer). Verified in a real
// browser; this test keeps the anchor from being dropped. Source contract only: layout needs a browser.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const source = readFileSync(new URL('../../components/ui/image-dropzone.tsx', import.meta.url), 'utf8')

test('every sr-only file input has a positioned ancestor of its own', () => {
  const dropTarget = source.match(/<label[\s\S]*?className="([^"]+)"[\s\S]*?<input id=\{id\} type="file"[^>]*sr-only/)
  assert.ok(dropTarget, 'the drop target label wraps the sr-only file input')
  assert.match(dropTarget[1], /(^|\s)relative(\s|$)/, 'the drop target label is `relative`')
  const change = source.match(/<Button asChild[^>]*className="([^"]+)"[\s\S]*?<input id=\{`\$\{id\}-change`\}[^>]*sr-only/)
  assert.ok(change, 'the change button wraps the sr-only file input')
  assert.match(change[1], /(^|\s)relative(\s|$)/, 'the change button is `relative`')
})

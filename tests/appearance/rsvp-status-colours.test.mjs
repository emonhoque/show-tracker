// No colour theme repaints a selected RSVP status button (B-89). Reads the stylesheets; no network and no Supabase.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

// B-89: a selected RSVP button owns its fill, border and text colour in shows.css. A theme rule that repaints the
// generic outline or secondary controls must leave it alone, otherwise the status text lands on the theme's fill.
test('B-89: no theme repaints a selected RSVP status button, whose colours come from one status token', () => {
  const read = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const rules = (css) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({ selector: selector.trim(), body }))
  const themes = readdirSync(new URL('../../app/themes/', import.meta.url)).filter((file) => file.endsWith('.css'))
  assert.ok(themes.includes('prism.css'))
  let guarded = 0
  for (const file of themes) {
    for (const { selector, body } of rules(read(`app/themes/${file}`))) {
      if (!/data-variant="(outline|secondary)"/.test(selector) || !/(background|border-color|color)\s*:/.test(body)) continue
      for (const part of selector.split(/,(?![^()]*\))/)) {
        const safe = part.includes(':not([data-status][aria-pressed="true"])')
          || (/\[aria-pressed="true"\]/.test(part.replace(':not([data-status][aria-pressed="true"])', '')) && part.includes(':not([data-status])'))
        assert.ok(safe, `${file}: "${part.trim()}" would repaint a selected RSVP button`)
        guarded++
      }
    }
  }
  assert.ok(guarded >= 4, 'the Prism control rules are still checked')

  // The component rules pair text, border and fill on the same status token, at both widths.
  const shows = read('app/shows/shows.css')
  const selected = rules(shows).filter(({ selector }) => selector === '.show-rsvp-button[aria-pressed="true"]')
  assert.ok(selected.some(({ body }) => /color:\s*var\(--rsvp-active\)/.test(body) && /background:\s*color-mix\(in srgb, var\(--rsvp-active\)/.test(body)))
  assert.ok(selected.some(({ body }) => /background:\s*var\(--rsvp-active\)/.test(body) && /color:\s*var\(--background\)/.test(body)))
  for (const status of ['going', 'maybe', 'not_going']) {
    assert.match(shows, new RegExp(`\\.show-rsvp-button\\[data-status="${status}"\\]\\[aria-pressed="true"\\]\\s*\\{\\s*--rsvp-active:`))
  }
})

// Colour themes as server-rendered styles: light and dark, retired themes, the Prism material and contrast rules. Reads the
// stylesheets; no network, no Supabase.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const registry = await import('../../lib/theme-registry.ts')
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')

const alice = '30000000-0000-4000-8000-0000000000a1'

// --- Theme styles ---------------------------------------------------------------------------------

test('every theme is styled by server-rendered attributes: light base, explicit dark, system through a media query', () => {
  const css = registry.themeStyleSheet()
  const ids = Object.keys(registry.themeRegistry)
  assert.deepEqual(ids, ['monochrome', 'blacklight', 'lemonade', 'crimson', 'prism'], 'the MAINT-08.1 collection, in order')
  for (const id of ids) {
    assert.match(id, /^[a-z0-9]+(-[a-z0-9]+)*$/, `${id} fits the profiles.theme_id format check`)
    const base = `html[data-color-theme="${id}"]`
    const palette = registry.themeRegistry[id]
    assert.ok(css.includes(`${base}{color-scheme:light;--palette-background:${palette.light.background}`), `${id} light`)
    assert.ok(css.includes(`${base}[data-appearance="dark"]{color-scheme:dark;--palette-background:${palette.dark.background}`), `${id} dark`)
    assert.ok(css.includes(`@media (prefers-color-scheme:dark){${base}[data-appearance="system"]{color-scheme:dark;--palette-background:${palette.dark.background}`), `${id} system`)
    for (const appearance of ['light', 'dark']) {
      for (const [token, value] of Object.entries(palette[appearance])) assert.match(value, /^#[0-9a-f]{6}$/, `${id}/${appearance} ${token}`)
    }
  }
  assert.equal(registry.themeRegistry.blacklight.dark.background, '#000000', 'Blacklight Dark is pure black')
  // Only Crimson Dark separates its fill from its accent; every other palette fills with its accent unchanged.
  for (const id of ids) for (const appearance of ['light', 'dark']) {
    const palette = registry.resolvePalette(id, appearance)
    const separate = id === 'crimson' && appearance === 'dark'
    assert.equal(palette['primary-fill'] !== palette.primary, separate, `${id}/${appearance} primary-fill`)
  }
  assert.equal(registry.resolvePalette('crimson', 'dark')['primary-fill'], '#a6000b', 'the supplied deep red stays the fill')
  // Crimson Light has a red primary, so its destructive button is tonal; every other destructive button stays solid.
  for (const id of ids) for (const appearance of ['light', 'dark']) {
    const palette = registry.resolvePalette(id, appearance)
    const tonal = id === 'crimson' && appearance === 'light'
    assert.equal(palette['danger-fill'], tonal ? '#fde8e8' : palette.danger, `${id}/${appearance} danger-fill`)
    assert.equal(palette['on-danger'], tonal ? palette.danger : palette.background, `${id}/${appearance} on-danger`)
    assert.equal(palette['selected-foreground'], tonal ? palette.primary : palette.foreground, `${id}/${appearance} selected-foreground`)
  }
  const crimsonLight = registry.resolvePalette('crimson', 'light')
  assert.deepEqual([crimsonLight.primary, crimsonLight['primary-fill'], crimsonLight['on-primary']], ['#a6000b', '#a6000b', '#fafafa'])
  for (const id of ids) assert.deepEqual(Object.keys(registry.themeRegistry[id]), ['label', 'light', 'dark'], `${id} is listed like every other theme`)
  assert.ok(registry.isThemeId(registry.defaultThemeId))
  assert.doesNotMatch(css, /\.dark|\.light/, 'no class-based rules that need a script')
})

test('retired themes read as their replacement with the appearance mode kept, and can never be saved again', () => {
  assert.deepEqual(registry.retiredThemeIds, { afterglow: registry.defaultThemeId, marquee: 'crimson', 'liquid-glass': 'prism' })
  for (const [retired, replacement] of Object.entries(registry.retiredThemeIds)) {
    assert.equal(registry.isThemeId(retired), false, `${retired} is not selectable`)
    assert.ok(registry.isThemeId(replacement), `${retired} maps to a current theme`)
    for (const mode of registry.appearanceModes) {
      assert.deepEqual(registry.normalizeThemePreferences({ theme_id: retired, appearance_mode: mode }), { theme_id: replacement, appearance_mode: mode })
      assert.deepEqual(registry.parseAppearanceCookie(`v1:${alice}:${retired}:${mode}`), { userId: alice, preferences: { theme_id: replacement, appearance_mode: mode } })
    }
  }
  for (const unknown of ['sepia', 'catppuccin', 'constructor', '__proto__', 'hasOwnProperty', 42, null, undefined]) {
    assert.equal(registry.normalizeThemePreferences({ theme_id: unknown, appearance_mode: 'dark' }).theme_id, null, String(unknown))
  }
})

test('Prism material is scoped to its own theme and falls back to opaque surfaces', () => {
  const css = read('../../app/themes/prism.css').replace(/\/\*[\s\S]*?\*\//g, '')
  assert.match(read('../../app/globals.css'), /@import "\.\/themes\/prism\.css";/)
  // Every style rule's selector list (inside or outside @media/@supports) must start each selector with the theme root.
  const rules = []
  const walk = (text) => {
    let depth = 0, start = 0
    for (let i = 0; i < text.length; i++) {
      if (text[i] === '{') {
        if (depth === 0) {
          const prelude = text.slice(start, i).trim()
          const close = matchBrace(text, i)
          if (prelude.startsWith('@')) walk(text.slice(i + 1, close))
          else rules.push({ prelude, body: text.slice(i + 1, close) })
          i = close
          start = i + 1
          continue
        }
        depth++
      }
    }
  }
  const matchBrace = (text, open) => {
    let depth = 0
    for (let i = open; i < text.length; i++) {
      if (text[i] === '{') depth++
      else if (text[i] === '}' && --depth === 0) return i
    }
    throw new Error('unbalanced braces')
  }
  walk(css)
  assert.ok(rules.length > 15, `found ${rules.length} rules`)
  for (const { prelude } of rules) {
    for (const selector of prelude.split(/,(?![^()]*\))/)) {
      assert.match(selector.trim(), /^html\[data-color-theme="prism"\]/, selector.trim())
    }
  }
  // Theme-independent geometry and type (DESIGN.md §12.1): a theme may change colour, background, border colour,
  // shadow, opacity and backdrop filtering, never a font, size, radius, spacing, transform or layout property.
  // Only the decorative pseudo-elements (the fixed atmosphere and the dialog rim) position themselves.
  const geometry = /(^|[;\s])(font[\w-]*|letter-spacing|line-height|text-transform|border-radius|border-width|border-style|border|outline[\w-]*|width|height|min-[\w-]+|max-[\w-]+|padding[\w-]*|margin[\w-]*|gap|inset[\w-]*|top|right|bottom|left|transform|scale|translate|rotate|zoom|display|position|flex[\w-]*|grid[\w-]*|order|transition[\w-]*|animation[\w-]*)\s*:/
  for (const { prelude, body } of rules) {
    if (/::before$/.test(prelude.trim())) continue
    assert.doesNotMatch(body, geometry, `${prelude.trim()} sets a geometry or type property`)
  }
  assert.match(css, /@supports \(backdrop-filter: blur\(1px\)\) or \(-webkit-backdrop-filter: blur\(1px\)\)/, 'glass only where blur is supported')
  assert.match(css, /@media \(prefers-reduced-transparency: reduce\), \(prefers-contrast: more\)/, 'opaque on request')
  assert.doesNotMatch(css, /@keyframes|animation\s*:|transition[^;]*(backdrop-)?filter/, 'nothing animates a filter')
  // The poster viewer and a new medal's window bring their own dark ground and light text: glass must reach neither.
  // A rule that only takes the material away (`none`) is not one of them.
  const glassed = [...css.matchAll(/\[data-slot="dialog-content"\]([^,{]*(?:,[^,{]*\))?)[^{]*\{([^}]*)\}/g)].filter(([, , body]) => /(background(-color|-image)?|box-shadow|content)\s*:(?!\s*none\s*;)/.test(body))
  assert.equal(glassed.length, 3)
  for (const [rule, exceptions] of glassed) assert.match(exceptions, /^:not\(\.show-poster-dialog, \.cab-reveal\)/, rule.slice(0, 120))
  // Text must stay readable over any backdrop when the preferences are not reported (see the file header).
  const opacity = (name) => [...css.matchAll(new RegExp(`--glass-${name}-opacity: (\\d+)%`, 'g'))].map((m) => Number(m[1]))
  assert.ok(Math.min(...opacity('chrome')) >= 86 && Math.min(...opacity('overlay')) >= 92)
})

test('show cards stand off the page in every theme: a soft shadow in light, a lighter surface in dark, and never a shadow within a shadow', () => {
  const css = registry.themeStyleSheet()
  const light = (hex) => [1, 3, 5].reduce((sum, at) => sum + parseInt(hex.slice(at, at + 2), 16), 0)
  for (const id of Object.keys(registry.themeRegistry)) {
    for (const appearance of ['light', 'dark']) {
      const card = registry.showCardTones(id, appearance), page = registry.resolvePalette(id, appearance).background
      for (const [name, value] of Object.entries(card)) assert.ok(css.includes(`--show-card-${name}:${value}`), `${id} ${appearance} ${name}`)
      if (appearance === 'light') {
        assert.doesNotMatch(card.shadow, /inset/, `${id}: a shadow under the card`)
        assert.notEqual(card.shadow, card['open-shadow'])
      } else {
        assert.ok(light(card.tray) < light(page) || page === '#000000', `${id}: the tray lies below the page`)
        assert.ok(light(card.rest) > light(page) + 12, `${id}: a card is not the colour of its page`)
        assert.ok(light(card.open) > light(card.rest), `${id}: an open card is higher`)
        assert.ok(light(card.inset) > light(card.open) + 9, `${id}: the answer's track is seen on the card, open or not`)
        for (const shadow of [card.shadow, card['open-shadow']]) assert.match(shadow, /^inset 0 1px 0 rgb\(255 255 255 \/ \.0\d+\)$/, `${id}: only a light edge`)
      }
    }
  }
  const shows = read('../../app/shows/shows.css').split('V2.2.4: the height of show')[1]
  assert.match(shows, /\.series-card \.show-row \{ --height-shadow: 0 0 #0000; \}/)
  assert.match(shows, /\.series-card\[data-expanded\] \{ --height-shadow: 0 0 #0000;/)
  assert.match(read('../../app/themes/prism.css'), /\.series-card \.show-row \{\s*--glass-shadow: 0 0 #0000;\s*\}/, 'in Prism as well')
  assert.match(shows, /box-shadow: var\(--tw-ring-offset-shadow, 0 0 #0000\), var\(--tw-ring-shadow, 0 0 #0000\), var\(--height-shadow\);/, 'the ring of a linked card stays')
  assert.doesNotMatch(shows, /transition|animation|transform|padding|margin|(?<!box-)width|height:|gradient|filter|light-dark\(/, 'tone and shadow only')
})

test('fields stand apart from the page, a card and a dialog in every theme, and one rule gives them their look', () => {
  const css = registry.themeStyleSheet()
  const light = (hex) => [1, 3, 5].reduce((sum, at) => sum + parseInt(hex.slice(at, at + 2), 16), 0)
  for (const id of Object.keys(registry.themeRegistry)) for (const appearance of ['light', 'dark']) {
    const field = registry.fieldTones(id, appearance), palette = registry.resolvePalette(id, appearance)
    for (const [name, value] of Object.entries(field)) assert.ok(css.includes(`--field-${name}:${value}`), `${id} ${appearance} ${name}`)
    for (const under of ['background', 'surface']) {
      assert.ok(Math.abs(light(field.edge) - light(palette[under])) > 100, `${id} ${appearance}: the edge shows on ${under}`)
      if (appearance === 'dark') assert.ok(light(field.surface) > light(palette[under]) + 30, `${id}: lighter than ${under}`)
    }
  }
  assert.match(read('../../components/ui/input.tsx'), /border-input bg-field .*shadow-\[var\(--field-shadow\)\]/)
  assert.doesNotMatch(read('../../components/show-editor/show-editor.css'), /--field-(surface|edge|shadow):/, 'no form has tones of its own')
})

test('on-primary content always sits on the primary fill, never on the accent role', async () => {
  const { readdirSync } = await import('node:fs')
  const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const next = new URL(entry.name + (entry.isDirectory() ? '/' : ''), dir)
    return entry.isDirectory() ? walk(next) : /\.(tsx|css)$/.test(entry.name) ? [next] : []
  })
  const problems = []
  let pairs = 0
  for (const file of ['../../app/', '../../components/'].flatMap((dir) => walk(new URL(dir, import.meta.url)))) {
    const name = file.pathname.split('/show-tracker/').pop()
    const text = readFileSync(file, 'utf8')
    if (name.endsWith('.tsx')) {
      for (const [, , classes] of text.matchAll(/(["'`])((?:(?!\1)[^\n])*text-primary-foreground(?:(?!\1)[^\n])*)\1/g)) {
        pairs += 1
        if (!/bg-primary-fill\b/.test(classes)) problems.push(`${name}: ${classes.slice(0, 90)}`)
      }
    } else if (name !== 'app/globals.css') {
      for (const [rule] of text.matchAll(/[^{}]*\{[^{}]*\}/g)) {
        if (!/color:\s*var\(--primary-foreground\)/.test(rule)) continue
        pairs += 1
        if (!/background(-color)?:\s*var\(--primary-fill\)/.test(rule)) problems.push(`${name}: ${rule.trim().split('{')[0]}`)
      }
    }
  }
  assert.ok(pairs >= 12, `found ${pairs} on-primary pairings`)
  assert.deepEqual(problems, [])
})

test('a red text button hovers on a red tint, never on the selected fill where Crimson Dark reads 3.6:1', async () => {
  const { readdirSync } = await import('node:fs')
  const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const next = new URL(entry.name + (entry.isDirectory() ? '/' : ''), dir)
    return entry.isDirectory() ? walk(next) : /\.tsx$/.test(entry.name) ? [next] : []
  })
  const problems = []
  let found = 0
  for (const file of ['../../app/', '../../components/'].flatMap((dir) => walk(new URL(dir, import.meta.url)))) {
    for (const [tag] of readFileSync(file, 'utf8').matchAll(/<(?:Button|ActionButton|IconButton)\b(?:=>|[^>])*>/g)) {
      if (!/\btext-danger\b/.test(tag)) continue
      found += 1
      if (!/hover:bg-danger\//.test(tag) && !/\biconOnly\b/.test(tag)) problems.push(`${file.pathname.split('/show-tracker/').pop()}: ${tag.slice(0, 90)}`)
    }
  }
  // MAINT-19C moved the badge catalog's red Delete buttons into its overflow menu (destructive menu items); FC-048
  // (QA-016) moved the tracked-artist Stop tracking button into its row's menu the same way.
  assert.ok(found >= 6, `found ${found} red buttons`)
  assert.deepEqual(problems, [])
})

test('no stylesheet other than the Prism material keys anything on the colour theme', async () => {
  const { readdirSync } = await import('node:fs')
  const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const next = new URL(entry.name + (entry.isDirectory() ? '/' : ''), dir)
    return entry.isDirectory() ? walk(next) : /\.css$/.test(entry.name) ? [next] : []
  })
  const keyed = ['../../app/', '../../components/'].flatMap((dir) => walk(new URL(dir, import.meta.url)))
    .filter((file) => !file.pathname.endsWith('/app/themes/prism.css') && /data-color-theme/.test(readFileSync(file, 'utf8')))
  assert.deepEqual(keyed.map((file) => file.pathname.split('/show-tracker/').pop()), [])
})

test('appearance initialization has no bootstrap script, hidden body or suppressed hydration warning', () => {
  const layout = read('../../app/layout.tsx')
  assert.doesNotMatch(layout, /visibility|beforeInteractive|suppressHydrationWarning|<Script|themeBootstrapScript|initial-theme/)
  assert.match(layout, /data-color-theme=\{theme_id \?\? defaultThemeId\} data-appearance=\{appearance_mode\}/)
  assert.equal(registry.themeBootstrapScript, undefined)
  const provider = read('../../components/ThemeProvider.tsx')
  assert.doesNotMatch(provider, /classList|suppressHydrationWarning/)
  for (const file of ['../../app/globals.css', '../../components/ui/oauth-provider-button.css']) {
    assert.doesNotMatch(read(file), /(^|[\s,{])\.dark[\s{.:,]/m, `${file} still keys on the .dark class`)
  }
})

test('the installed iPhone app: every top surface gives the status bar a colour (DEC-846)', () => {
  // iOS reads the background of a pinned layer at the top of the page. Glass has none, and a layer over the whole screen is not asked.
  const prism = read('../../app/themes/prism.css').replace(/\r\n/g, '\n')
  const installed = prism.slice(prism.indexOf('@supports (-webkit-touch-callout: none)'))
  const bar = installed.match(/header\[data-slot="app-navigation"\] \{([^}]*)\}/)?.[1] ?? ''
  assert.match(bar, /background-color: color-mix\(in srgb, #fff var\(--glass-sheen-top\), var\(--palette-surface\)\);/)
  assert.match(bar, /\n\s*backdrop-filter: none;/)
  assert.equal(prism.match(/--glass-sheen-top: 6%;/g)?.length, 2, 'dark, and system while the phone is dark')

  const strip = read('../../app/globals.css').replace(/\r\n/g, '\n').match(/\.status-bar-edge \{\n\s+display: block;([^}]*)\}/)?.[1] ?? ''
  assert.match(strip, /position: fixed;/)
  assert.match(strip, /height: calc\(var\(--status-bar-fade, 12px\)/, 'iOS ignores a layer of 10px or less')
  assert.match(strip, /background-color: var\(--status-bar-edge\);/)
  for (const [component, styles] of [
    ['achievements/AchievementReveal.tsx', '../../components/achievements/cabinet.css'],
    ['recap/stories/RecapStoryPlayer.tsx', '../../components/recap/stories/story.css'],
    ['PosterViewer.tsx', '../../components/poster-viewer.css'],
  ]) {
    assert.match(read(`../../components/${component}`), /<span className="status-bar-edge" aria-hidden="true" \/>/, component)
    assert.match(read(styles), /--status-bar-edge: /, styles)
  }
  assert.match(read('../../app/auth/auth.css').replace(/\r\n/g, '\n'), /\.auth-welcome \{\n\s+position: sticky;\n/)
})

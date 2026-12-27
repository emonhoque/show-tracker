// FT-0298 / DR-019: pages and lists import links, labels and limits from these modules, so none of them may bring a
// validation library with it. Request schemas live in the *-schemas modules, which only the server imports.
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join, normalize, relative } from 'node:path'

const root = fileURLToPath(new URL('../../', import.meta.url))

/** The runtime imports of a source file: type-only imports are erased by the compiler and do not count. */
function imports(file) {
  const source = readFileSync(file, 'utf8')
  return [...source.matchAll(/^\s*(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s+)?['"]([^'"]+)['"]/gm)].map((match) => match[1])
}

function resolve(from, specifier) {
  const base = specifier.startsWith('@/') ? join(root, specifier.slice(2)) : specifier.startsWith('.') ? join(dirname(from), specifier) : null
  if (!base) return null
  return ['', '.ts', '.tsx', '/index.ts', '/index.tsx'].map((end) => normalize(base + end)).find((path) => /\.tsx?$/.test(path) && existsSync(path)) ?? null
}

/** The first chain of imports from `file` to the package, or null. */
function chainTo(file, packageName, seen = new Set()) {
  if (seen.has(file)) return null
  seen.add(file)
  for (const specifier of imports(file)) {
    if (specifier === packageName) return [relative(root, file), packageName]
    const next = resolve(file, specifier)
    const rest = next && chainTo(next, packageName, seen)
    if (rest) return [relative(root, file), ...rest]
  }
  return null
}

test('the modules every list and card imports do not bring zod to the browser', () => {
  for (const name of [
    'components/ShowCard.tsx', 'components/ReleaseCard.tsx', 'lib/entities.ts', 'lib/series.ts', 'lib/tickets.ts',
    'lib/artist-directory.ts', 'lib/group-directory.ts', 'lib/recap-stats.ts', 'lib/show-import/limits.ts',
    'lib/companion/schedule.ts', 'components/home/HomeDashboard.tsx', 'app/shows/ShowsPage.tsx', 'app/profile/ProfilePage.tsx', 'components/ShowDetail.tsx',
  ]) {
    assert.equal(chainTo(join(root, name), 'zod')?.join(' > ') ?? null, null)
  }
  assert.ok(chainTo(join(root, 'lib/entity-schemas.ts'), 'zod'), 'the walk does find zod where it is')
})

test('the everyday pages leave the picture drawing, the show forms and one-time code to the moment they are wanted', () => {
  const chain = (page, target, seen = new Set()) => {
    if (seen.has(page)) return null
    seen.add(page)
    if (relative(root, page).replaceAll('\\', '/') === target) return [target]
    for (const specifier of imports(page)) {
      const next = resolve(page, specifier)
      const rest = next && chain(next, target, seen)
      if (rest) return [relative(root, page), ...rest]
    }
    return null
  }
  for (const page of ['components/home/HomeDashboard.tsx', 'app/shows/ShowsPage.tsx', 'components/ShowDetail.tsx', 'components/SeriesDetail.tsx', 'components/EntityPage.tsx', 'app/profile/ProfilePage.tsx', 'app/profile/recap/RecapPage.tsx']) {
    for (const target of ['lib/artwork/create.ts', 'components/show-editor/AddShowDialog.tsx', 'components/show-editor/EditShowDialog.tsx', 'components/introduction/WelcomeIntroduction.tsx']) {
      assert.equal(chain(join(root, page), target)?.join(' > ') ?? null, null)
    }
  }
  assert.ok(chain(join(root, 'components/show-editor/AddShowDialog.tsx'), 'components/show-editor/ShowEditor.tsx'), 'the walk does find a module that is imported')
})

// Focused regression checks for MAINT-22 UI refinements (AC-01, AC-03, AC-05, AC-06).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const root = new URL('../../', import.meta.url)
const source = (path) => readFileSync(new URL(path, root), 'utf8')

test('AC-03 / AC-05: SegmentedControl uses flex-auto so w-fit segments keep natural width and padding', () => {
  const seg = source('components/ui/segmented-control.tsx')
  assert.match(seg, /\bflex-auto\b/)
  assert.doesNotMatch(seg, /\bflex-1\b/)
  assert.match(seg, /\bpx-4\b/)
})

test('AC-01: management pages wire primary creation buttons (and Show Bulk Import secondary) to existing workflows', () => {
  const shows = source('components/admin/ShowManagementDirectory.tsx')
  assert.match(shows, /<AddShowModal[\s\S]*open=\{adding\}/)
  assert.match(shows, /variant="outline" asChild[\s\S]*settingsHref\('bulk-import'\)[\s\S]*Bulk Import/)
  assert.match(shows, /<Plus aria-hidden="true" \/>Add show/)

  const artists = source('components/artists/ArtistManagement.tsx')
  assert.match(artists, /admin-directory-actions[\s\S]*<AddArtistModal/)

  const venues = source('components/admin/VenueManagement.tsx')
  assert.match(venues, /admin-directory-head[\s\S]*admin-directory-actions[\s\S]*<Plus aria-hidden="true" \/>Add venue/)
  assert.doesNotMatch(venues, /variant="outline"[^>]*>[\s\S]*Add venue/)
  assert.match(venues, /<VenueEditDialog[\s\S]*value=\{EMPTY_VENUE\}/)

  const groups = source('components/groups/GroupManagement.tsx')
  assert.match(groups, /admin-directory-actions[\s\S]*<Plus aria-hidden="true" \/>Add group/)
  assert.match(groups, /creating && \([\s\S]*<SeriesDialog open onOpenChange=\{setCreating\}/)
})

test('AC-03: Show Management filter controls align horizontally and use consistent spacing', () => {
  const shows = source('components/admin/ShowManagementDirectory.tsx')
  assert.match(shows, /className="admin-show-filters"/)
  assert.match(shows, /visibleLabel="Filter by venue"/)
  assert.match(shows, /visibleLabel="Filter by artist"/)
  const css = source('components/admin/admin-directories.css')
  assert.match(css, /\.admin-show-filters\s*\{[^}]*gap:\s*10px 14px/)
})

test('AC-06: compact Administration sidebar link rules follow .settings-nav .settings-nav-link so they take effect', () => {
  const css = source('components/settings/settings.css')
  const baseIdx = css.indexOf('.settings-nav .settings-nav-link {')
  const adminIdx = css.indexOf('.settings-nav .settings-admin-group .settings-nav-link {')
  assert.ok(baseIdx !== -1 && adminIdx !== -1 && adminIdx > baseIdx, 'compact admin link rule overrides base nav link rule')
})

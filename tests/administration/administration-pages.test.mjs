// Presentation contracts shared by the administration pages: filters, dialogs, creation buttons and the compact navigation.
// Reads the sources only.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const read = (path) => readFileSync(new URL('../../' + path, import.meta.url), 'utf8')

// ---- Presentation contracts ----------------------------------------------------------------------------------
test('Group Management filters sit in the shared admin filter toolbar', () => {
  assert.match(read('components/groups/GroupManagement.tsx'), /className="admin-filter-toolbar"/)
  assert.doesNotMatch(read('components/groups/group-management.css'), /\.group-chips/)
  const css = read('components/settings/admin-directory.css')
  assert.match(css, /\.admin-filter-toolbar \{[^}]*flex-wrap: wrap/)
  assert.match(css, /@container settings-admin \(min-width: 40rem\)[\s\S]*border-inline-start: 1px solid var\(--border\)/)
})

test('the badge catalog is full width with creation in a dialog, filters, counts and a quiet lock', () => {
  const ui = read('app/profile/badges/admin/BadgesAdmin.tsx')
  const dialogs = read('app/profile/badges/admin/BadgeDialogs.tsx')
  for (const text of ['Create badge', 'Name, description or key', 'Lifetime', 'Yearly', 'Active', 'Archived', 'Revoked', 'Not earned yet']) {
    assert.ok(ui.includes(text), text)
  }
  assert.match(dialogs, /function CreateBadgeDialog/)
  assert.match(ui, /className="sr-only"/, 'the lock is explained to assistive technology')
  for (const source of [ui, dialogs]) assert.doesNotMatch(source, /#[0-9a-f]{3,8}\b/i, 'no hard-coded colours')
})

test('invitations are a full-width history with an Invite member dialog; members are a compact directory whose decisions go through their own dialogs', () => {
  const invitations = read('app/profile/invitations/admin/InvitationsAdmin.tsx')
  assert.match(invitations, /Invite member/)
  assert.match(invitations, /function InviteDialog/)
  assert.match(invitations, /Historical records/)
  assert.match(invitations, /formatAdminTimestamp/)
  const members = read('app/profile/settings/registration/RegistrationMembers.tsx')
  for (const text of ['Joined', 'Last sign-in', 'Sign-in methods', 'Administrators', 'Avatar']) assert.ok(members.includes(text), text)
  assert.doesNotMatch(members, /method: '(POST|PATCH|PUT|DELETE)'|is_admin:\s*true|rpc\(/i, 'the list itself changes nothing, and nobody is made an administrator')
})

const root = new URL('../../', import.meta.url)
const source = (path) => readFileSync(new URL(path, root), 'utf8')

test('SegmentedControl uses flex-auto so w-fit segments keep natural width and padding', () => {
  const seg = source('components/ui/segmented-control.tsx')
  assert.match(seg, /\bflex-auto\b/)
  assert.doesNotMatch(seg, /\bflex-1\b/)
  assert.match(seg, /\bpx-4\b/)
})

test('management pages wire primary creation buttons (and Import & Export secondary on Shows) to existing workflows', () => {
  const shows = source('components/admin/ShowManagementDirectory.tsx')
  assert.match(shows, /<AddShowDialog[\s\S]*open=\{adding\}/)
  assert.match(shows, /<AdminPageActions>[\s\S]*variant="outline" asChild[\s\S]*settingsHref\('bulk-import'\)[\s\S]*Import &amp; Export[\s\S]*<\/AdminPageActions>/)
  assert.match(shows, /<Plus aria-hidden="true" \/>Add show/)

  const artists = source('components/artists/ArtistManagement.tsx')
  assert.match(artists, /<AdminPageActions>[\s\S]*Match Apple Music[\s\S]*<AddArtistModal[\s\S]*<\/AdminPageActions>/)

  const venues = source('components/admin/VenueManagement.tsx')
  assert.match(venues, /<AdminPageViews>[\s\S]*Possible duplicates[\s\S]*<AdminPageActions>[\s\S]*<Plus aria-hidden="true" \/>Add venue/)
  assert.doesNotMatch(venues, /variant="outline"[^>]*>[\s\S]*Add venue/)
  assert.match(venues, /<VenueEditDialog[\s\S]*value=\{EMPTY_VENUE\}/)

  const groups = source('components/groups/GroupManagement.tsx')
  assert.match(groups, /<AdminPageActions>[\s\S]*<Plus aria-hidden="true" \/>Add group/)
  assert.match(groups, /creating && \([\s\S]*<SeriesDialog open onOpenChange=\{setCreating\}/)
})

test('the five management pages share one heading row, one toolbar and one Filters control', () => {
  for (const path of ['components/admin/ShowManagementDirectory.tsx', 'components/artists/ArtistManagement.tsx', 'components/releases/ReleaseCatalogTab.tsx',
    'components/releases/AppleMusicTab.tsx', 'components/admin/VenueManagement.tsx', 'components/groups/GroupManagement.tsx']) {
    const page = source(path)
    assert.match(page, /className="admin-toolbar">[\s\S]*<SearchField[\s\S]*<NativeSelect[\s\S]*<AdminFilters[\s\S]*<\/AdminFilters>\)?\}?\s*<\/div>/, `${path}: search, sort and Filters share the toolbar`)
    assert.doesNotMatch(page, /directory-controls|admin-directory-actions/, path)
  }
  // On a phone a secondary action shows its icon only; its words stay for assistive technology.
  const css = source('components/settings/settings.css')
  assert.match(css, /\.admin-action-secondary > \.admin-action-label \{[^}]*clip-path: inset\(50%\)/)
  // Possible duplicates is a view, not also a filter; the old filter address opens the view.
  const venues = source('components/admin/VenueManagement.tsx')
  assert.match(venues, /LIST_FILTERS = VENUE_FILTERS\.filter\(\(value\) => value !== 'duplicates'\)/)
  assert.match(venues, /venueStart\(address\(\)\)/)
  assert.match(source('lib/hooks/use-start-address.ts'), /new URLSearchParams\(/)
})

test('Show Management filter controls align horizontally and use consistent spacing', () => {
  const shows = source('components/admin/ShowManagementDirectory.tsx')
  assert.match(shows, /className="admin-show-filters"/)
  assert.match(shows, /visibleLabel="Filter by venue"/)
  assert.match(shows, /visibleLabel="Filter by artist"/)
  const css = source('components/admin/admin-directories.css')
  assert.match(css, /\.admin-show-filters\s*\{[^}]*gap:\s*10px 14px/)
})

test('compact Administration sidebar link rules follow .settings-nav .settings-nav-link so they take effect', () => {
  const css = source('components/settings/settings.css')
  const baseIdx = css.indexOf('.settings-nav .settings-nav-link {')
  const adminIdx = css.indexOf('.settings-nav .settings-admin-group .settings-nav-link {')
  assert.ok(baseIdx !== -1 && adminIdx !== -1 && adminIdx > baseIdx, 'compact admin link rule overrides base nav link rule')
})

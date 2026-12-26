// The account menu in the shared global navigation header. Reads the sources only.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')

// --- Shared account menu --------------------------------------------------------------------------

test('the name at the top of the account menu opens the member\'s own community profile', () => {
  const menu = read('../../components/AccountMenu.tsx')
  assert.match(menu, /<Link href=\{profileHref\}/, 'the name and photo are a link when the address is known')
  assert.match(menu, /<DropdownMenuLabel/, 'and a plain label otherwise')
  assert.match(read('../../components/AppNavigation.tsx'), /profileHref=\{member\?\.profileHref \?\? null\}/)
  const account = read('../../lib/auth/account.ts')
  assert.match(account, /memberPath\(\{ userId, username:/, 'the address is the username page, or the id page without a username')
})

test('the account menu replaces the direct Settings link in the shared global navigation header only', () => {
  const menu = read('../../components/AccountMenu.tsx')
  assert.deepEqual([...menu.matchAll(/<(?:User|Settings|Palette|LogOut) aria-hidden="true" \/>([A-Za-z ]+?)(?:<|\{)/g)].map((m) => m[1].trim()).sort(), ['Appearance', 'Settings'])
  assert.doesNotMatch(menu, /href="\/profile"/, 'the identity header is the one link to the community profile')
  assert.match(menu, /href=\{settingsHref\('appearance'\)\}/)
  assert.match(menu, /requestUnsavedExitDecision\(\)/)
  assert.match(menu, /<SignOutDialog/, 'signing out asks first (FT-0354)')
  assert.match(menu, /await signOutThisDevice\(\)/)
  assert.doesNotMatch(menu, /useActionState\(|import \{ signOut \}/, 'the menu uses the shared sign-out path, not its own')
  assert.doesNotMatch(menu, /DropdownMenuSub|SegmentedControl|AppearancePicker|is_admin|Light|Dark/)
  const nav = read('../../components/AppNavigation.tsx')
  assert.match(nav, /<AccountMenu/)
  assert.doesNotMatch(nav, /Profile settings/, 'AppNavigation no longer links straight to Settings')
  for (const file of ['../../components/home/HomeDashboard.tsx', '../../app/shows/ShowsPage.tsx', '../../app/music/page.tsx', '../../components/ui/page-title-bar.tsx', '../../components/ProfileTabs.tsx']) {
    assert.doesNotMatch(read(file), /AccountMenu/, `${file}: no duplicate account menu in page headers`)
  }
  assert.match(read('../../components/settings/SettingsWorkspace.tsx'), /<section aria-labelledby="appearance-heading">/)
})

test('the account menu is non-modal so opening it keeps the document scrollbar and does not shift the layout', () => {
  assert.match(read('../../components/AccountMenu.tsx'), /<DropdownMenu modal=\{false\}(?:\s|>)/)
  // Scoped to this instance: the shared wrapper and the other menus keep Radix's default behaviour, and no
  // scrollbar-compensation CSS is involved.
  assert.doesNotMatch(read('../../components/ui/dropdown-menu.tsx'), /modal/)
  for (const file of ['../../components/ShowActions.tsx', '../../components/MerchItemDialog.tsx']) {
    assert.doesNotMatch(read(file), /modal=\{false\}/, file)
  }
  assert.doesNotMatch(read('../../app/globals.css'), /scrollbar-gutter|data-scroll-locked/)
})

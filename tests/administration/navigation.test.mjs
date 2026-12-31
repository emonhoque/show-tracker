// The grouped administration navigation model. No network and no Supabase.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const root = new URL('../../', import.meta.url)
const sections = await import('../../lib/settings-sections.ts')

const source = (path) => readFileSync(new URL(path, root), 'utf8')

test('navigation: a member with permissions is offered only the entries these open, a member without any none (V2.3.6)', async () => {
  const { PERMISSIONS } = await import('../../lib/permissions.ts')
  const offered = (...permissions) => sections.administrationFor({ administrator: false, permissions }).map(({ id }) => id)
  assert.deepEqual(offered(), [])
  assert.deepEqual(sections.administrationByGroup({ administrator: false, permissions: [] }), [])
  assert.deepEqual(sections.administrationByGroup(null), [], 'not known is nothing')
  assert.deepEqual(offered('badges.manage'), ['secret-badges'])
  // Whoever manages a kind of record answers what members report about it.
  assert.deepEqual(offered('venues.manage').slice(0, 1), ['corrections'])
  // What is never offered to anybody but a full administrator, whatever permissions they hold.
  const everything = offered(...PERMISSIONS)
  for (const id of ['bulk-import', 'registration', 'access', 'explore', 'journal', 'integrations', 'data-management', 'infrastructure', 'audit-log']) assert.ok(!everything.includes(id), id)
  assert.equal(sections.firstAdministrationSection({ administrator: true, permissions: [] }), 'corrections')
  assert.equal(sections.firstAdministrationSection({ administrator: false, permissions: ['badges.manage'] }), 'secret-badges')
})

// ---- Navigation ------------------------------------------------------------------------------------------------------

test('navigation: three administration groups in order, short labels, unchanged URLs, an icon for every section', () => {
  assert.deepEqual(sections.administrationGroups.map((group) => [group.id, group.label]), [['content', 'Content management'], ['community', 'Community'], ['system', 'System']])
  assert.deepEqual(sections.administrationByGroup({ administrator: true, permissions: [] }).map(({ id, sections: list }) => [id, list.map((s) => s.label)]), [
    ['content', ['Corrections', 'Shows', 'Artists', 'Releases', 'Venues', 'Groups', 'Import & Export']],
    ['community', ['Registration & Members', 'Access Management', 'Explore Show Tracker', 'Studio', 'Secret Badges']],
    ['system', ['Integrations & Jobs', 'Data Management', 'Infrastructure', 'Audit Log']],
  ])
  const href = Object.fromEntries(sections.administrationSections.map((s) => [s.id, s.href]))
  // Existing destinations keep their addresses; the four new ones live beside them.
  assert.deepEqual(href, {
    corrections: '/profile/settings/admin/corrections',
    'show-management': '/profile/settings/admin/shows', 'artist-management': '/profile/settings/admin/artists',
    'release-management': '/profile/settings/admin/releases', 'venue-management': '/profile/settings/admin/venues',
    'group-management': '/profile/settings/admin/groups', 'bulk-import': '/profile/settings/admin/bulk-importer',
    registration: '/profile/settings/admin/registration', access: '/profile/settings/admin/access', explore: '/profile/settings/admin/explore', studio: '/profile/settings/admin/studio', 'secret-badges': '/profile/settings/admin/badges',
    integrations: '/profile/settings/admin/integrations', 'data-management': '/profile/settings/admin/data',
    infrastructure: '/profile/settings/admin/infrastructure',
    'audit-log': '/profile/settings/admin/audit',
  })
  const icons = source('components/settings/admin-icons.ts')
  for (const { id } of sections.administrationSections) assert.match(icons, new RegExp(`^ +'?${id}'?: [A-Z]`, 'm'), `${id} has an icon`)
  const layout = source('components/settings/SettingsLayout.tsx')
  assert.match(layout, /role="group"/, 'each category is a labelled group')
  assert.match(layout, /settings-admin-group-label/)
  // Category headings are labels, not controls, and nothing in the sidebar collapses.
  assert.doesNotMatch(layout, /<button|<Button|aria-expanded/i)
  for (const [id, path] of [['show-management', 'shows'], ['venue-management', 'venues'], ['integrations', 'integrations'], ['data-management', 'data'], ['infrastructure', 'infrastructure']]) {
    assert.match(source(`app/profile/settings/admin/${path}/page.tsx`), new RegExp(`requireSettingsAdmin\\('${id}'\\)`), `${path} page checks on the server`)
  }
})

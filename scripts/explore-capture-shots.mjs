// The pictures of the Explore guides (WS-L): one entry per picture. `guide` is the guide's key (so one guide can be regenerated),
// `run` opens the screen and returns the element to capture, or nothing for the visible viewport. Fictional Demo data only.
// A picture never shows wording that exists only in the Demo ("Not available in the demo", the Demo badge is in the header and stays).
const settle = (page) => page.waitForTimeout(350)

// A region of a tall page around an element, full width, so the fixed header and tab bar are not drawn over it.
const around = async (locator, pad = 10) => {
  const box = await locator.boundingBox()
  return { clip: { x: 0, y: Math.max(0, Math.round(box.y - pad)), width: 390, height: Math.round(box.height + pad * 2) } }
}

// Notifications are not delivered in the Demo, so the list is filled with made-up rows for the picture only.
const mockNotifications = async (page) => {
  const hour = 3600_000
  const items = [
    { id: 'd0000000-0000-4000-8000-000000000001', category: 'show_changes', kind: 'show.changed', title: 'Glass Pilots moved to 7:30 PM', body: 'Doors are now at 7:30.', url: '/shows', reason: 'You are going to this show.', at: new Date(Date.now() - 2 * hour).toISOString(), read: false, dismissed: false },
    { id: 'd0000000-0000-4000-8000-000000000002', category: 'achievements', kind: 'badge.earned', title: 'Badge unlocked: Double Digits', body: 'You have been to 10 shows.', url: '/profile/badges', reason: 'Achievements', at: new Date(Date.now() - 5 * hour).toISOString(), read: false, dismissed: false },
    { id: 'd0000000-0000-4000-8000-000000000003', category: 'bucket_list', kind: 'bucket.show', title: 'Aurora Vale was added to a show', body: 'Friday at Harborline Hall.', url: '/shows', reason: 'On your bucket list.', at: new Date(Date.now() - 30 * hour).toISOString(), read: true, dismissed: false },
  ]
  const body = { items, unread: 2, nextBefore: null }
  await page.route('**/api/notifications?**', (route) => route.fulfill({ json: body }))
  await page.route('**/api/notifications', (route) => (route.request().method() === 'GET' ? route.fulfill({ json: body }) : route.continue()))
}
// Adds a goal through the page: the Goal choice (by its label, when not "Shows attended") and a target that is not yet reached.
const addGoal = async (page, kind, target) => {
  await page.getByRole('button', { name: 'Add goal' }).first().click(); await page.waitForTimeout(600)
  const dialog = page.getByRole('dialog')
  if (kind) { await dialog.getByRole('button').filter({ hasText: 'Shows attended' }).click(); await page.waitForTimeout(300); await page.getByText(kind, { exact: true }).last().click(); await page.waitForTimeout(300) }
  await dialog.locator('input[type=number]').fill(String(target))
  await dialog.getByRole('button', { name: 'Add goal' }).click(); await page.waitForTimeout(1000)
}
const addBucket = async (page, term) => {
  await page.getByPlaceholder('Search artists').fill(term); await page.waitForTimeout(1200)
  await page.getByRole('button', { name: /^Add/ }).first().click(); await page.waitForTimeout(900)
}

export const SHOTS = [
  // -- Get started --------------------------------------------------------------------------------------------------------------
  { id: 'account-menu', guide: 'account-sign-in', height: 560, run: async ({ page, go }) => {
    await go('/shows'); await page.getByRole('button', { name: /account menu|Jordan|JR/i }).first().click(); await settle(page) } },
  { id: 'account-settings', guide: 'account-sign-in', height: 640, run: async ({ go }) => { await go('/profile/settings/account') } },
  { id: 'install-card', guide: 'install-offline', height: 2400, run: async ({ page, go }) => {
    await go('/profile/settings/account'); return around(page.locator('section.install-settings')) } },
  { id: 'offline-settings', guide: 'install-offline', height: 820, run: async ({ go }) => { await go('/profile/settings/offline') } },
  { id: 'appearance', guide: 'make-it-yours', height: 900, run: async ({ go }) => { await go('/profile/settings/appearance') } },
  { id: 'privacy-settings', guide: 'privacy', height: 760, run: async ({ go }) => { await go('/profile/settings/privacy') } },

  // -- Plan your shows ----------------------------------------------------------------------------------------------------------
  { id: 'shows-upcoming', guide: 'find-shows', height: 844, run: async ({ go }) => { await go('/shows') } },
  { id: 'shows-search', guide: 'find-shows', height: 844, run: async ({ page, go }) => {
    await go('/shows'); await page.getByRole('searchbox', { name: /Search shows/i }).or(page.getByPlaceholder(/Search shows/i)).first().fill('harbor'); await page.waitForTimeout(1500) } },
  { id: 'shows-filters', guide: 'find-shows', height: 844, run: async ({ page, go }) => {
    await go('/shows'); await page.getByRole('button', { name: 'Filters' }).click(); await page.waitForTimeout(700) } },
  { id: 'shows-past', guide: 'find-shows', height: 844, run: async ({ page, go }) => {
    await go('/shows'); await page.getByRole('tab', { name: 'Past' }).click(); await page.waitForTimeout(1500) } },
  { id: 'shows-calendar', guide: 'find-shows', height: 844, run: async ({ page, go }) => {
    await go('/shows'); await page.getByRole('tab', { name: 'Calendar' }).click(); await page.waitForTimeout(1500) } },
  { id: 'going-card', guide: 'say-going', height: 3000, run: async ({ page, go }) => {
    await go('/shows'); return around(page.locator('article').filter({ has: page.getByRole('group', { name: /Your RSVP for Night Bureau/ }) }), 6) } },
  { id: 'going-page', guide: 'say-going', height: 2400, run: async ({ page, go }) => {
    await go('/shows/glass-pilots-2026-12-25'); return around(page.locator('section.show-detail-section').filter({ has: page.getByRole('heading', { name: 'Your plan' }) }), 6) } },
  { id: 'expenses-hidden', guide: 'costs-merch', height: 2400, run: async ({ page, go }) => {
    await go('/shows/glass-pilots-2026-12-25'); return around(page.locator('section.show-detail-section').filter({ has: page.getByRole('heading', { name: 'Your expenses' }) }), 6) } },
  { id: 'expenses-revealed', guide: 'costs-merch', height: 2400, run: async ({ page, go }) => {
    await go('/shows/glass-pilots-2026-12-25'); await page.getByRole('button', { name: 'Reveal' }).first().click(); await settle(page)
    return around(page.locator('section.show-detail-section').filter({ has: page.getByRole('heading', { name: 'Your expenses' }) }), 6) } },
  { id: 'merch', guide: 'costs-merch', height: 844, run: async ({ go }) => { await go('/profile/merch') } },
  { id: 'group-page', guide: 'groups-sharing', height: 844, run: async ({ go }) => { await go('/series/hollow-coast-winter-run') } },
  { id: 'group-share', guide: 'groups-sharing', height: 560, run: async ({ page, go }) => {
    await go('/series/hollow-coast-winter-run'); await page.getByRole('button', { name: /group actions|more actions|actions/i }).first().click(); await settle(page) } },
  // -- Concert day --------------------------------------------------------------------------------------------------------------
  // The clock is set in the browser to the evening of the show (the Demo's own dates move with the calendar).
  { id: 'concert-before', guide: 'concert-day', time: '2027-01-07T19:00:00-05:00', height: 900, run: async ({ go }) => { await go('/shows/night-bureau-midnight-session-2027-01-07/day') } },
  { id: 'concert-checklist', guide: 'concert-day', time: '2027-01-07T19:00:00-05:00', height: 2600, run: async ({ page, go }) => {
    await go('/shows/night-bureau-midnight-session-2027-01-07/day'); return around(page.locator('section').filter({ has: page.getByRole('heading', { name: 'Checklist' }) }).last(), 6) } },
  // -- Festival Mode ------------------------------------------------------------------------------------------------------------
  { id: 'festival-top', guide: 'festival-mode', height: 844, run: async ({ go }) => { await go('/series/spring-bloom-festival/festival') } },
  { id: 'festival-grid', guide: 'festival-mode', height: 3600, run: async ({ page, go }) => {
    await go('/series/spring-bloom-festival/festival'); return around(page.locator('section').filter({ has: page.getByRole('heading', { name: /^Schedule/ }) }).last(), 6) } },
  // -- Your history -------------------------------------------------------------------------------------------------------------
  { id: 'history-builder', guide: 'rebuild-history', height: 844, run: async ({ go }) => { await go('/shows/history') } },
  { id: 'history-ticked', guide: 'rebuild-history', height: 844, run: async ({ page, go }) => {
    await go('/shows/history'); const boxes = page.getByRole('checkbox'); await boxes.nth(1).check(); await boxes.nth(2).check(); await page.waitForTimeout(500) } },
  { id: 'recap-top', guide: 'recap', height: 844, run: async ({ go }) => { await go('/profile/recap') } },
  { id: 'recap-highlights', guide: 'recap', height: 3200, run: async ({ page, go }) => {
    await go('/profile/recap'); return around(page.locator('section').filter({ has: page.getByRole('heading', { name: 'Highlights' }) }).last(), 6) } },
  { id: 'recap-community', guide: 'recap', height: 844, run: async ({ page, go }) => {
    await go('/profile/recap'); await page.getByRole('tab', { name: 'Community' }).click(); await page.waitForTimeout(1500) } },
  { id: 'badges-top', guide: 'badges', height: 844, run: async ({ go }) => { await go('/profile/badges') } },
  { id: 'badges-all', guide: 'badges', height: 3000, run: async ({ page, go }) => {
    await go('/profile/badges'); return around(page.locator('section').filter({ has: page.getByRole('heading', { name: 'All achievements' }) }).last(), 6) } },
  { id: 'goals-added', guide: 'goals', height: 844, run: async ({ page, go }) => {
    await go('/profile/goals'); await addGoal(page, null, 14); await addGoal(page, 'Unique artists seen', 20); await page.waitForTimeout(800) } },
  { id: 'goals-dialog', guide: 'goals', height: 844, run: async ({ page, go }) => {
    await go('/profile/goals'); await page.getByRole('button', { name: 'Add goal' }).first().click(); await page.waitForTimeout(700) } },
  { id: 'passport', guide: 'passport', height: 900, run: async ({ page, go }) => {
    await go('/profile/goals'); await page.getByRole('heading', { name: 'Passport', level: 2 }).scrollIntoViewIfNeeded(); await page.evaluate(() => window.scrollBy(0, -70)); await settle(page) } },
  // -- Artists and music --------------------------------------------------------------------------------------------------------
  { id: 'artist-top', guide: 'artist-pages', height: 844, run: async ({ go }) => { await go('/artists/night-bureau') } },
  { id: 'artist-more', guide: 'artist-pages', height: 3600, run: async ({ page, go }) => {
    await go('/artists/night-bureau'); return around(page.locator('section').filter({ has: page.getByRole('heading', { name: /Recent releases/ }) }).last(), 6) } },
  { id: 'bucket-empty', guide: 'bucket-list', height: 700, run: async ({ go }) => { await go('/profile/goals/bucket-list') } },
  { id: 'bucket-filled', guide: 'bucket-list', height: 844, run: async ({ page, go }) => {
    await go('/profile/goals/bucket-list'); await addBucket(page, 'Aurora'); await addBucket(page, 'Hollow'); await page.waitForTimeout(800) } },
  { id: 'music-releases', guide: 'music-releases', height: 844, run: async ({ go }) => { await go('/music') } },
  { id: 'music-artists', guide: 'music-releases', height: 844, run: async ({ page, go }) => {
    await go('/music'); await page.getByRole('tab', { name: 'Artists' }).click(); await page.waitForTimeout(1500) } },
  // -- Stay in the loop ---------------------------------------------------------------------------------------------------------
  { id: 'notifications-center', guide: 'notification-center', height: 844, mock: mockNotifications, run: async ({ go }) => { await go('/notifications') } },
  { id: 'notifications-menu', guide: 'notification-center', height: 844, mock: mockNotifications, run: async ({ page, go }) => {
    await go('/notifications'); await page.locator('.notification-more').first().click(); await settle(page) } },
  { id: 'notification-settings', guide: 'reminders-push', height: 900, run: async ({ go }) => { await go('/profile/settings/notifications') } },
  { id: 'notification-timing', guide: 'reminders-push', height: 2600, run: async ({ page, go }) => {
    await go('/profile/settings/notifications'); return around(page.locator('section, div').filter({ has: page.getByRole('heading', { name: 'Reminders and quiet hours' }) }).last(), 6) } },
  // -- Administration -----------------------------------------------------------------------------------------------------------
  { id: 'admin-directory', guide: 'administration', admin: true, height: 1500, run: async ({ page, go }) => {
    await go('/profile/settings'); await page.getByRole('link', { name: /Administration/ }).first().click(); await page.waitForTimeout(1500) } },
]

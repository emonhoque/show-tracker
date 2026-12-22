// The pictures of the Explore guides (WS-L): one entry per picture. `guide` is the guide's key (so one guide can be regenerated),
// `run` opens the screen and returns the element to capture, or nothing for the visible viewport. Fictional Demo data only.
// A picture never shows wording that exists only in the Demo ("Not available in the demo", the Demo badge is in the header and stays).
const settle = (page) => page.waitForTimeout(350)

// A region of a tall page around an element, full width, so the fixed header and tab bar are not drawn over it.
const around = async (locator, pad = 10) => {
  const box = await locator.boundingBox()
  return { clip: { x: 0, y: Math.max(0, Math.round(box.y - pad)), width: 390, height: Math.round(box.height + pad * 2) } }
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
]

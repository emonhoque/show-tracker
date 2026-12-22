// A small catalog for Demo Mode and the tests (WS-K, D-11g), so the public demo shows a working Explore Show Tracker while the
// production catalog is still empty. The text is short, true to the app and fictional only in its examples.
import type { ExploreCatalog } from '@/lib/explore/catalog'

export const demoExploreCatalog: ExploreCatalog = {
  revision: 2,
  reviewedApp: '2.2.0',
  publishedAt: '2026-12-21',
  categories: [
    { key: 'plan-your-shows', title: 'Plan your shows' },
    { key: 'your-history', title: 'Your history' },
  ],
  guides: [
    {
      key: 'mark-going', category: 'plan-your-shows', title: 'Tell friends you are going',
      summary: 'Mark a show as Going and see who else is.',
      purpose: 'Going tells your friends the plan and keeps your own list of upcoming shows.',
      steps: ['Open a show from Shows.', 'Choose Going.', 'See the other members who are going.'],
      example: 'You open the Saturday warehouse show, choose Going, and notice two friends already did.',
      href: '/shows', revision: 1, addedIn: 1, status: 'published', audience: 'everyone',
    },
    {
      key: 'concert-day', category: 'plan-your-shows', title: 'The Concert Day view',
      summary: 'One calm page for the night of the show.',
      purpose: 'On the day, the Concert Day view keeps the details you need in one place.',
      steps: ['Open a show you are going to on the day.', 'Use the Concert tab for set times and your plans.'],
      example: 'You check the doors time and who is meeting where, without hunting through chat.',
      href: '/shows', revision: 1, addedIn: 1, status: 'published', audience: 'everyone',
    },
    {
      key: 'goals-and-passport', category: 'your-history', title: 'Goals and Passport',
      summary: 'Set a personal target and see the places you have been.',
      purpose: 'Goals track a target you choose. The Passport collects the venues, cities and regions you have been to.',
      steps: ['Open Profile, then Goals.', 'Choose Add goal, start from a suggestion and change anything.', 'Open Passport beside it to turn through your stamps.'],
      example: 'You aim for 12 shows this year and watch the count follow your attendance.',
      href: '/profile/goals', revision: 1, addedIn: 2, status: 'published', audience: 'everyone',
    },
    {
      key: 'recap', category: 'your-history', title: 'Your Recap',
      summary: 'A look back at your year in shows.',
      purpose: 'The Recap turns the shows you attended into a year in review you can play and share.',
      steps: ['Open Profile, then Recap.', 'Choose a year.', 'Play your story or download the artwork.'],
      example: 'You review last year, see your most-seen artist and share the summary.',
      href: '/profile/recap', revision: 2, addedIn: 1, status: 'published', audience: 'everyone',
    },
  ],
  history: [
    { revision: 1, publishedAt: '2026-12-01', app: '2.1.6', summary: 'First guides.', added: ['mark-going', 'concert-day', 'recap'], updated: [], retired: [] },
    { revision: 2, publishedAt: '2026-12-21', app: '2.2.0', summary: 'Goals and Passport; the Recap guide revised.', added: ['goals-and-passport'], updated: ['recap'], retired: [] },
  ],
}

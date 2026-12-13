// Demo Mode only (TD-01b). The two fictional accounts a visitor can explore as (identities from demo/seed.mjs; a test
// keeps the two in step). Every visitor has a private copy of both, so changes made as one stay visible as the other.
export const DEMO_ROLES = {
  member: { id: '12300000-0000-4000-8000-000000000001', name: 'Jordan Reyes' },
  admin: { id: '12300000-0000-4000-8000-000000000000', name: 'Avery Lin' },
} as const

export type DemoRole = keyof typeof DEMO_ROLES

export const isDemoRole = (value: unknown): value is DemoRole => value === 'member' || value === 'admin'

/** The public source and release notes the demo links to. */
export const DEMO_REPOSITORY_URL = 'https://github.com/emonhoque/show-tracker'

// V2.2 WS-K (FT-0329): the shape of the Explore Show Tracker catalog and its validation. The catalog itself is a versioned file in
// this repository (content/explore/catalog.ts, D-11a): member-facing text only, committed by the owner-requested publication step,
// shipped by the normal release. The application never reads the private documentation repository. Pure.

export const GUIDE_KEY = /^[a-z0-9][a-z0-9-]{0,59}$/
export type GuideAudience = 'everyone' | 'admin'
export type GuideStatus = 'published' | 'retired'

export interface ExploreCategory { key: string; title: string }

/** The interactive demonstrations that exist (WS-L). A guide names one by key; each runs on its own temporary state and writes nothing. */
export const EXPLORE_DEMOS = ['going', 'goals', 'bucket-list', 'notifications'] as const
export type ExploreDemoKey = (typeof EXPLORE_DEMOS)[number]

/** A picture in a guide: a compressed WebP capture of the app in Dark Mode with fictional data, under public/explore/. */
export interface ExploreFigure {
  src: string
  /** What the picture shows, for people who cannot see it. Required. */
  alt: string
  /** One short sentence under the picture; for a stepped guide, the step it shows. */
  caption?: string
  width: number
  height: number
}

export interface ExploreGuide {
  /** Permanent, never shown to members and never reused. */
  key: string
  category: string
  title: string
  /** One sentence for the lists. */
  summary: string
  /** What it is for and why it helps. */
  purpose: string
  /** The steps, each one short sentence. */
  steps: readonly string[]
  /** A practical example. */
  example: string
  /** The real feature, an in-app path; empty when the guide has no page to open. */
  href: string
  /** Captures, in reading order. */
  figures?: readonly ExploreFigure[]
  /** An interactive demonstration, shown after the steps. */
  demo?: ExploreDemoKey
  /** Raised only for a substantial redesign: every member explores the guide again and it shows as Updated. */
  revision: number
  /** The catalog revision that first published it; the guide is New while it is the current catalog revision. */
  addedIn: number
  status: GuideStatus
  audience: GuideAudience
}

export interface ExploreHistoryEntry {
  revision: number
  /** yyyy-MM-dd */
  publishedAt: string
  /** The application version the catalog was reviewed against. */
  app: string
  summary: string
  added: readonly string[]
  updated: readonly string[]
  retired: readonly string[]
}

export interface ExploreCatalog {
  /** Raised by every publication. */
  revision: number
  /** The application version the catalog was last reviewed against. */
  reviewedApp: string
  /** yyyy-MM-dd of the last publication; null while nothing was published. */
  publishedAt: string | null
  categories: readonly ExploreCategory[]
  guides: readonly ExploreGuide[]
  history: readonly ExploreHistoryEntry[]
}

const day = /^\d{4}-\d{2}-\d{2}$/
const int = (value: unknown, min: number, max: number) => Number.isInteger(value) && (value as number) >= min && (value as number) <= max

/** Every problem of a catalog, in plain words; empty when it can be published. */
export function catalogProblems(catalog: ExploreCatalog): string[] {
  const problems: string[] = []
  if (!int(catalog.revision, 1, 10000)) problems.push('The catalog revision must be a whole number from 1.')
  if (catalog.publishedAt !== null && !day.test(catalog.publishedAt)) problems.push('publishedAt must be yyyy-MM-dd or null.')
  const categories = new Set<string>()
  for (const category of catalog.categories) {
    if (!GUIDE_KEY.test(category.key) || categories.has(category.key)) problems.push(`Category key "${category.key}" is not unique or not valid.`)
    if (!category.title.trim()) problems.push(`Category "${category.key}" has no title.`)
    categories.add(category.key)
  }
  const keys = new Set<string>()
  for (const guide of catalog.guides) {
    if (!GUIDE_KEY.test(guide.key) || keys.has(guide.key)) problems.push(`Guide key "${guide.key}" is not unique or not valid.`)
    keys.add(guide.key)
    if (!categories.has(guide.category)) problems.push(`Guide "${guide.key}" is in an unknown category.`)
    if (!guide.title.trim() || !guide.summary.trim() || !guide.purpose.trim() || !guide.example.trim()) problems.push(`Guide "${guide.key}" is missing text.`)
    if (guide.steps.length === 0 || guide.steps.some((step) => !step.trim())) problems.push(`Guide "${guide.key}" needs at least one step, none empty.`)
    for (const figure of guide.figures ?? []) {
      if (!/^\/explore\/[a-z0-9][a-z0-9-]*\.webp$/.test(figure.src)) problems.push(`Guide "${guide.key}" has a picture outside /explore/ or not WebP: ${figure.src}.`)
      if (!figure.alt.trim()) problems.push(`Guide "${guide.key}" has a picture with no alternative text: ${figure.src}.`)
      if (!int(figure.width, 100, 2000) || !int(figure.height, 100, 6000)) problems.push(`Guide "${guide.key}" has a picture with no valid size: ${figure.src}.`)
    }
    if (guide.demo !== undefined && !(EXPLORE_DEMOS as readonly string[]).includes(guide.demo)) problems.push(`Guide "${guide.key}" names a demonstration that does not exist.`)
    if (guide.href !== '' && !/^\/(?!\/)[^\s]*$/.test(guide.href)) problems.push(`Guide "${guide.key}" must link to an in-app path.`)
    if (!int(guide.revision, 1, 1000)) problems.push(`Guide "${guide.key}" has an invalid revision.`)
    if (!int(guide.addedIn, 1, catalog.revision)) problems.push(`Guide "${guide.key}" was added in a revision the catalog does not have.`)
    if (guide.status !== 'published' && guide.status !== 'retired') problems.push(`Guide "${guide.key}" has an unknown status.`)
    if (guide.audience !== 'everyone' && guide.audience !== 'admin') problems.push(`Guide "${guide.key}" has an unknown audience.`)
    // Engineering identifiers never reach members.
    if (/\b(FT|DEC|DR|MIG|SEC|WS)-\d+/.test([guide.title, guide.summary, guide.purpose, guide.example, ...guide.steps, ...(guide.figures ?? []).flatMap((figure) => [figure.alt, figure.caption ?? ''])].join(' '))) problems.push(`Guide "${guide.key}" shows an internal identifier.`)
  }
  const revisions = new Set<number>()
  for (const entry of catalog.history) {
    if (revisions.has(entry.revision) || !int(entry.revision, 1, catalog.revision) || !day.test(entry.publishedAt)) problems.push(`History entry ${entry.revision} is not valid.`)
    revisions.add(entry.revision)
    for (const key of [...entry.added, ...entry.updated, ...entry.retired]) if (!keys.has(key)) problems.push(`History entry ${entry.revision} names an unknown guide "${key}".`)
  }
  return problems
}

/** Guides a member may be shown. Retired guides are never shown and never counted; administrator guides only to administrators. */
export function availableGuides(catalog: ExploreCatalog, viewer: { isAdmin: boolean }): ExploreGuide[] {
  return catalog.guides.filter((guide) => guide.status === 'published' && (guide.audience === 'everyone' || viewer.isAdmin))
}

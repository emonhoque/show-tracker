import type { Metadata } from 'next'

// Browser titles read "Page Name - Show Tracker" (DEC-395). The root layout's template adds the suffix to the name each
// page or segment layout gives. Next.js applies a template only to segments below the one that defines it, and a layout
// whose title is a plain string ends the template for every page under it. So a segment layout names itself with
// sectionTitle, which keeps the template for the pages below, and the one page in the root segment (Home) states its
// whole title. Detail pages name the record they show with components/DocumentTitle.tsx.

export const TITLE_TEMPLATE = '%s - Show Tracker'

/** A page's whole title. */
export const pageTitle = (name: string): string => TITLE_TEMPLATE.replace('%s', name)

/** A segment layout's title: its own name, keeping the template for every page below it. */
export function sectionTitle(name: string): NonNullable<Metadata['title']> {
  return { default: name, template: TITLE_TEMPLATE }
}

/** The title of a page in the root segment, which the root layout's template does not reach. */
export function rootPageTitle(name: string): NonNullable<Metadata['title']> {
  return { absolute: pageTitle(name) }
}

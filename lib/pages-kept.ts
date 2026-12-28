/**
 * The pages that may be asked for before the member has decided to open them: each says how long the router may keep it
 * (`unstable_dynamicStaleTime`) and reads its data again behind what it shows (lib/page-answers.tsx), so a page asked for and then not
 * opened is never shown old. tests/ui/link-prefetch.test.mjs keeps this in step with the pages.
 */
const KEPT = [/^\/(?:shows|music|profile)?$/, /^\/profile\/(?:badges|goals|goals\/bucket-list|journal|merch|passport|recap|spending|studio)$/, /^\/(?:artists|series|venues)\/[^/]+$/, /^\/shows\/(?!history$)[^/]+$/]

export function isKeptPage(href: string): boolean {
  const path = href.split(/[?#]/, 1)[0].replace(/(?<=.)\/$/, '')
  return KEPT.some((page) => page.test(path))
}

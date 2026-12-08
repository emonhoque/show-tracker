// Optional custom artwork for built-in achievements (R-19). When NEXT_PUBLIC_BADGE_IMAGE_BASE is set, `{base}/{key}.png`
// replaces the bundled medal for that key, falling back to the SVG if the image fails. V2 leaves it unset; whether V1
// production sets it is verified in Phase 9 (P9-01) without modifying V1.
const BADGE_IMAGE_BASE = process.env.NEXT_PUBLIC_BADGE_IMAGE_BASE ?? ''

/** Display-only artwork for a secret already earned and visible to the viewer. */
export interface SecretArtwork {
  kind: 'artist' | 'merch'
  customUrl?: string | null
  photoUrl?: string | null
  legacyUrl?: string | null
}

export function getBadgeImageUrl(badgeKey: string): string | null {
  if (!BADGE_IMAGE_BASE) return null
  return `${BADGE_IMAGE_BASE}/${badgeKey}.png`
}

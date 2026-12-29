// Demo Mode (TD-01b): what client components show in the public demo. Presentation only. This build-time flag never
// grants anything: every demo capability is enforced on the server by isDemoMode() (lib/supabase/project-guard.ts),
// which also refuses to run when this flag is set without the server's own demo configuration.
export const DEMO_UI = process.env.NEXT_PUBLIC_SHOW_TRACKER_DEMO === '1'

export { DEMO_REPOSITORY_URL } from './accounts'

/** The demo's own generated artwork: show posters, release covers, artist images and merchandise photos (demo/art). */
export const DEMO_ARTWORK_PATH = /^\/demo-art\/(?:posters|covers|artists|merch)\/[a-z0-9-]{1,60}\.webp$/

/**
 * The demo's own synthetic artwork (served from public/demo-art, which only demo builds contain), trusted as artwork in
 * demo builds only. Production builds can never set the flag (isDemoMode refuses it without the server's demo
 * configuration), so this adds nothing there.
 */
export const isDemoArtworkPath = (value: unknown): value is string =>
  DEMO_UI && typeof value === 'string' && DEMO_ARTWORK_PATH.test(value)

/** The message shown where the demo deliberately does not perform an operation. */
export const DEMO_RESTRICTED = 'Not available in the demo.'

/**
 * What each administration page says about the demo, where it differs from a real deployment. Shown under the page's own
 * description. The server enforces every one of these limits; the notice only explains them.
 */
export const DEMO_ADMIN_NOTICES: Partial<Record<string, string>> = {
  'artist-management': 'Demo: Spotify and Apple Music are not connected, so searching them and linking new profiles report that the service is unavailable. Everything else here edits your private copy of the demo.',
  'release-management': 'Demo: the releases are fictional. Spotify and Apple Music are not connected, so searches, track lists and new Apple Music links report that the service is unavailable.',
  'bulk-import': 'Demo: an import is saved to your private copy of the demo only. Posters at outside addresses are not downloaded.',
  'registration': 'Demo: invitations are saved to your private copy of the demo and no email is ever sent. Invitation links do not create accounts here.',
  'secret-badges': 'Demo: badge changes are saved to your private copy of the demo. Artwork uploads are not available.',
  'journal': 'Demo: there is no store for photos here. The cards show the demo\'s own fictional artwork, and a new card can be made and saved as an image, but is not kept.',
  'studio': 'Demo: the stubs and the festival are fictional. New ones can be made and saved as an image, but are not kept.',
  'integrations': 'Demo: nothing is connected and no job runs. Statuses come from fictional records, and anything you save stays in your own demo copy. Nothing is sent to Discord.',
}

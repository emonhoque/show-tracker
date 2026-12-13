// Demo Mode (TD-01b): what client components show in the public demo. Presentation only. This build-time flag never
// grants anything: every demo capability is enforced on the server by isDemoMode() (lib/supabase/project-guard.ts),
// which also refuses to run when this flag is set without the server's own demo configuration.
export const DEMO_UI = process.env.NEXT_PUBLIC_SHOW_TRACKER_DEMO === '1'

export { DEMO_REPOSITORY_URL } from './accounts'

/** The message shown where the demo deliberately does not perform an operation. */
export const DEMO_RESTRICTED = 'Not available in the demo.'

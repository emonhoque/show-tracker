import 'server-only'
import { createSupabaseAdminClient } from './supabase/admin'

// V1-era shared secret-key client used by existing API routes.
// Built on the V2 admin client: modern secret key, V2 project guard.
// User-facing routes move to the per-request user client in P1-APP-08.
export const supabase = createSupabaseAdminClient()

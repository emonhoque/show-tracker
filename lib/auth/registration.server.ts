import 'server-only'

import { createSupabaseServerClient } from '@/lib/supabase/server'
import { registrationModeSchema, type RegistrationMode } from '@/lib/auth/registration'

export async function getRegistrationMode(
  supabase?: Awaited<ReturnType<typeof createSupabaseServerClient>>,
): Promise<RegistrationMode | null> {
  const client = supabase ?? await createSupabaseServerClient()
  const { data, error } = await client.rpc('get_registration_mode')
  const mode = registrationModeSchema.safeParse(data)
  return !error && mode.success ? mode.data : null
}

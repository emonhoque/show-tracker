import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { isDemoMode } from '@/lib/supabase/project-guard'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { AuthForm } from '../AuthForm'

export const metadata: Metadata = { title: 'Forgot Password' }

export default async function ForgotPassword() {
  // Demo Mode (TD-01b): no sign-up, password or email flows; visitors choose a demo account on the sign-in page.
  if (isDemoMode()) redirect('/auth/login')
  const { user } = await getAuthenticatedUser()
  return <AuthForm mode="forgot" signedIn={Boolean(user)} />
}

import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { isDemoMode } from '@/lib/supabase/project-guard'
import { AuthForm } from '../AuthForm'
import { getRegistrationMode } from '@/lib/auth/registration.server'

export const metadata: Metadata = { title: 'Sign Up' }

export default async function Signup({ searchParams }: PageProps<'/auth/signup'>) {
  // Demo Mode (TD-01b): no sign-up, password or email flows; visitors choose a demo account on the sign-in page.
  if (isDemoMode()) redirect('/auth/login')
  const [{ token }, registrationMode] = await Promise.all([searchParams, getRegistrationMode()])
  return <AuthForm mode="signup" registrationMode={registrationMode} token={typeof token === 'string' ? token : undefined} />
}

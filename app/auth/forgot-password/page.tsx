import type { Metadata } from 'next'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { AuthForm } from '../AuthForm'

export const metadata: Metadata = { title: 'Forgot Password' }

export default async function ForgotPassword() {
  const { user } = await getAuthenticatedUser()
  return <AuthForm mode="forgot" signedIn={Boolean(user)} />
}

import Link from 'next/link'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { AuthForm } from '../AuthForm'

export default async function ResetPassword() {
  const { user } = await getAuthenticatedUser()
  if (user) return <AuthForm mode="reset" />
  return <>
    <h1 className="text-2xl font-semibold">Open your reset email</h1>
    <p>Follow the link in your email to choose a new password.</p>
    <Link className="underline" href="/auth/forgot-password">Request a new link</Link>
  </>
}

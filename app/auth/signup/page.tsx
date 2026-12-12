import type { Metadata } from 'next'
import { AuthForm } from '../AuthForm'
import { getRegistrationMode } from '@/lib/auth/registration.server'

export const metadata: Metadata = { title: 'Sign Up' }

export default async function Signup({ searchParams }: PageProps<'/auth/signup'>) {
  const [{ token }, registrationMode] = await Promise.all([searchParams, getRegistrationMode()])
  return <AuthForm mode="signup" registrationMode={registrationMode} token={typeof token === 'string' ? token : undefined} />
}

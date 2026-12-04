import { AuthForm } from '../AuthForm'
import { getRegistrationMode } from '@/lib/auth/registration.server'

export default async function Signup({ searchParams }: PageProps<'/auth/signup'>) {
  const [{ token }, registrationMode] = await Promise.all([searchParams, getRegistrationMode()])
  return <AuthForm mode="signup" registrationMode={registrationMode} token={typeof token === 'string' ? token : undefined} />
}

import { AuthForm } from '../AuthForm'
import { safeNextPath } from '@/lib/auth/redirect'

const messages: Record<string, string> = {
  link_invalid_or_expired: 'This email link is invalid or has expired.',
  signup_not_allowed: 'Google sign-in was declined. New accounts need an invitation.',
  auth_callback_failed: 'Sign-in could not be completed. Please try again.',
}

export default async function Login({ searchParams }: PageProps<'/auth/login'>) {
  const { next, error } = await searchParams
  return <AuthForm mode="login" next={safeNextPath(typeof next === 'string' ? next : null)}
    notice={typeof error === 'string' && Object.hasOwn(messages, error) ? messages[error] : undefined} />
}

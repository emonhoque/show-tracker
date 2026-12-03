import Link from 'next/link'

export default async function VerifyEmail({ searchParams }: PageProps<'/auth/verify-email'>) {
  const recovery = (await searchParams).purpose === 'recovery'
  return <>
    <h1 className="text-2xl font-semibold">Check your email</h1>
    <p>{recovery ? 'If your email is registered, you will receive a password reset link.' : 'Follow the confirmation link in your inbox to finish signing up.'}</p>
    <Link className="underline" href="/auth/login">Back to sign in</Link>
  </>
}

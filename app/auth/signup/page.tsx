import { AuthForm } from '../AuthForm'

export default async function Signup({ searchParams }: PageProps<'/auth/signup'>) {
  const { token } = await searchParams
  return <AuthForm mode="signup" token={typeof token === 'string' ? token : undefined} />
}

import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export function AuthScreen({ title, description, onboarding = false, children }: {
  title: string
  description: string
  onboarding?: boolean
  children: ReactNode
}) {
  return (
    <section className={cn('auth-screen', onboarding && 'auth-screen-onboarding')} aria-labelledby="auth-title">
      <header className="auth-heading">
        <h1 id="auth-title">{title}</h1>
        <p>{description}</p>
      </header>
      <div className="auth-content">{children}</div>
    </section>
  )
}

import type { ReactNode, Ref } from 'react'
import { cn } from '@/lib/utils'

export function AuthScreen({ title, description, onboarding = false, progress, headingRef, children }: {
  title: string
  description: ReactNode
  onboarding?: boolean
  /** Where a multi-step screen is, for example "Step 1 of 2". */
  progress?: string
  /** Lets a multi-step screen move focus to the heading when the step changes. */
  headingRef?: Ref<HTMLHeadingElement>
  children: ReactNode
}) {
  return (
    <section className={cn('auth-screen', onboarding && 'auth-screen-onboarding')} aria-labelledby="auth-title">
      <header className="auth-heading">
        {progress && <p className="auth-progress">{progress}</p>}
        <h1 id="auth-title" ref={headingRef} tabIndex={headingRef ? -1 : undefined}>{title}</h1>
        <p>{description}</p>
      </header>
      <div className="auth-content">{children}</div>
    </section>
  )
}

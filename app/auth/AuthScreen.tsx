import type { ReactNode, Ref } from 'react'

export function AuthScreen({ title, description, headingRef, children }: {
  title: string
  description: ReactNode
  /** Lets a step that replaces another move focus to its heading. */
  headingRef?: Ref<HTMLHeadingElement>
  children: ReactNode
}) {
  return (
    <section className="auth-screen" aria-labelledby="auth-title">
      <header className="auth-heading">
        <h1 id="auth-title" ref={headingRef} tabIndex={headingRef ? -1 : undefined}>{title}</h1>
        <p>{description}</p>
      </header>
      <div className="auth-content">{children}</div>
    </section>
  )
}

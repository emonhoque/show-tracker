import type { ReactNode } from 'react'

export function AuthScreen({ title, description, children }: {
  title: string
  description: ReactNode
  children: ReactNode
}) {
  return (
    <section className="auth-screen" aria-labelledby="auth-title">
      <header className="auth-heading">
        <h1 id="auth-title">{title}</h1>
        <p id="auth-description">{description}</p>
      </header>
      <div className="auth-content">{children}</div>
    </section>
  )
}

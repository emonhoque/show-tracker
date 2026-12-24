import type { ReactNode } from 'react'
import { BrandMark } from '@/components/BrandMark'

/**
 * The brand's own ground above the form, and beside it on a wide screen, where there is room to say more. In place of the small mark the
 * other authentication pages have. The page's heading stays the form's.
 */
export function AuthWelcome({ name, detail, headline, text }: {
  name: string
  detail?: string
  /** On a wide screen, instead of the two above. */
  headline: string
  text: ReactNode
}) {
  return (
    <div className="auth-welcome">
      <p className="auth-welcome-brand"><BrandMark className="is-on-dark" />Show Tracker</p>
      <BrandMark className="auth-welcome-mark is-on-dark" />
      <div className="auth-welcome-narrow"><p>{name}</p>{detail && <p>{detail}</p>}</div>
      <div className="auth-welcome-wide"><p>{headline}</p><p>{text}</p></div>
    </div>
  )
}

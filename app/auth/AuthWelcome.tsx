import type { ReactNode } from 'react'
import { BrandMark } from '@/components/BrandMark'

/**
 * The brand's own ground above the form, and beside it on a wide screen, where there is room to say more. In place of the small mark the
 * other authentication pages have. The page's heading stays the form's.
 */
export function AuthWelcome({ name, detail, inApp, headline, text }: {
  name: string
  detail?: string
  /** Instead of the two above in the installed app on an iPhone or iPad, which keeps a sign-in of its own. */
  inApp?: { name: string; detail: string }
  /** On a wide screen, instead of the two above. */
  headline: string
  text: ReactNode
}) {
  return (
    <div className="auth-welcome">
      <p className="auth-welcome-brand"><BrandMark className="is-on-dark" />Show Tracker</p>
      <BrandMark className="auth-welcome-mark is-on-dark" />
      <div className="auth-welcome-narrow" data-browser={inApp ? '' : undefined}><p>{name}</p>{detail && <p>{detail}</p>}</div>
      {inApp && <div className="auth-welcome-narrow" data-app><p>{inApp.name}</p><p>{inApp.detail}</p></div>}
      <div className="auth-welcome-wide"><p>{headline}</p><p>{text}</p></div>
    </div>
  )
}

/** Over an invitation, whatever became of it: who sent it and to which group. */
export function InvitationWelcome({ group, inviter }: { group: string; inviter: string | null }) {
  return (
    <AuthWelcome name={inviter ? `${inviter} invited you` : 'You’re invited'} detail={`to ${group} on Show Tracker`}
      headline={inviter ? `${inviter} invited you to ${group}` : `You’re invited to ${group}`}
      text="Show Tracker is where the group keeps track of the shows it goes to together: plans, tickets, new music and every night you were there." />
  )
}

/** Where there is nobody to name: signing in, signing up without a link, and a link that matches no invitation. */
export function MembersWelcome({ inApp }: Pick<Parameters<typeof AuthWelcome>[0], 'inApp'>) {
  return (
    <AuthWelcome name="Show Tracker" headline="Every show, kept together" inApp={inApp}
      text="Plans, tickets, new music and every night you were there, for the members of your group." />
  )
}

// Demo Mode only (TD-01b): the sign-in page of the public demo. Visitors choose a fictional account instead of signing
// in; app/auth/demo/route.ts starts their private demo. Rendered only when the server is configured for Demo Mode.
import { ShieldCheck, Ticket } from 'lucide-react'
import { Alert } from '@/components/ui/alert'
import { AuthScreen } from './AuthScreen'
import { DEMO_REPOSITORY_URL, DEMO_ROLES } from '@/lib/demo/accounts'

const roles = [
  {
    role: 'member',
    icon: Ticket,
    label: 'Continue as a member',
    detail: `${DEMO_ROLES.member.name}, a regular with years of shows, tickets, merch, badges and a Recap.`,
  },
  {
    role: 'admin',
    icon: ShieldCheck,
    label: 'Continue as an administrator',
    detail: `${DEMO_ROLES.admin.name}, who runs the group: shows, members, invitations, releases and more.`,
  },
] as const

export function DemoChooser({ next, version, notice, success }: { next: string; version: string; notice?: string; success?: string }) {
  return (
    <AuthScreen title="Explore Show Tracker"
      description="A working copy of Show Tracker with fictional people, shows and artwork. No account needed.">
      {success && <Alert tone="success">{success}</Alert>}
      {notice && <Alert tone="danger">{notice}</Alert>}
      <div className="grid gap-3">
        {roles.map(({ role, icon: Icon, label, detail }) => (
          <form key={role} method="post" action="/auth/demo">
            <input type="hidden" name="role" value={role} />
            <input type="hidden" name="next" value={next} />
            <button type="submit" className="demo-role">
              <Icon aria-hidden="true" className="demo-role-icon" />
              <span className="grid gap-0.5 text-left">
                <span className="demo-role-label">{label}</span>
                <span className="demo-role-detail">{detail}</span>
              </span>
            </button>
          </form>
        ))}
      </div>
      <p className="demo-note">
        Your changes are kept in this browser for 24 hours and only you can see them. Switch accounts by signing out, and
        start over from Settings with Reset demo. Email, Discord, uploads and music services are not connected.
      </p>
      <p className="demo-note">
        <a href={DEMO_REPOSITORY_URL} className="underline underline-offset-4 hover:text-foreground">Source on GitHub</a>
        {' · '}
        <a href={`${DEMO_REPOSITORY_URL}/releases/tag/v${version}`} className="underline underline-offset-4 hover:text-foreground">Version {version}</a>
      </p>
    </AuthScreen>
  )
}

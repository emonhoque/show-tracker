import type { Metadata } from 'next'
import Link from '@/components/PressLink'
import { Button } from '@/components/ui/button'
import { getAccountIdentity } from '@/lib/auth/account'

export const metadata: Metadata = { title: 'Page Not Found' }

// Every missing address lands here: unknown routes, malformed slugs and records that are gone (MAINT-15, DEC-274).
// It says the same thing for all of them, so it never reveals whether something exists but cannot be read. "Browse
// shows" is a member page, so a signed-out visitor is not offered it.
export default async function NotFound() {
  const member = await getAccountIdentity()
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto flex min-h-[60dvh] max-w-[var(--app-content-width)] flex-col items-center justify-center gap-3 px-4 py-8 text-center"
    >
      <TicketStub />
      <h1 className="text-balance text-2xl font-headline tracking-headline">This page missed the show.</h1>
      <p className="max-w-md text-pretty text-sm text-muted-foreground">
        The link may be wrong, or what it pointed to has been removed.
      </p>
      <div className="mt-1 flex flex-wrap justify-center gap-2">
        <Button asChild><Link href="/">Back to Home</Link></Button>
        {member && <Button asChild variant="outline"><Link href="/shows">Browse shows</Link></Button>}
      </div>
    </main>
  )
}

/** A concert ticket with its stub: drawn from theme tokens, so it follows every theme and appearance. */
function TicketStub() {
  return (
    <svg viewBox="0 0 320 150" role="img" aria-label="Concert ticket marked 404" className="mb-4 w-full max-w-[18rem] -rotate-3">
      {/* Outline with a notch at each end of the perforation. */}
      <path
        className="fill-card stroke-border"
        strokeWidth="1.5"
        d="M12 1H220A12 12 0 0 0 244 1H308A11 11 0 0 1 319 12V138A11 11 0 0 1 308 149H244A12 12 0 0 0 220 149H12A11 11 0 0 1 1 138V12A11 11 0 0 1 12 1Z"
      />
      <path className="fill-primary/10" d="M244 2H308A10 10 0 0 1 318 12V138A10 10 0 0 1 308 148H244A12 12 0 0 0 232 137V13A12 12 0 0 0 244 2Z" />
      <path className="stroke-muted-foreground" strokeWidth="1.5" strokeDasharray="4 6" strokeLinecap="round" d="M232 20V130" />
      <text x="116" y="102" textAnchor="middle" fontSize="80" className="fill-foreground font-headline tracking-headline tabular-nums">404</text>
      <g className="fill-muted-foreground">
        {[[0, 5], [8, 2], [13, 2], [19, 6], [29, 2], [34, 4], [43, 2], [48, 6], [58, 2], [63, 5], [71, 3]].map(([y, height]) => (
          <rect key={y} x="254" y={38 + y} width="42" height={height} />
        ))}
      </g>
    </svg>
  )
}

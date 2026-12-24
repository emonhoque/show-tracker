import Link from '@/components/PressLink'
import { cn } from '@/lib/utils'

const linkClass = 'inline-flex min-h-6 items-center underline-offset-4 hover:text-foreground hover:underline'

/** The Privacy Policy and Terms of Service links on the sign-in screens and the legal pages. Members find them in Settings → Privacy. */
export function LegalLinks({ className }: { className?: string }) {
  return (
    <nav aria-label="Legal" className={cn('flex flex-wrap items-center justify-center gap-x-4 text-xs/4 text-muted-foreground', className)}>
      <Link href="/privacy" className={linkClass}>Privacy Policy</Link>
      <Link href="/terms" className={linkClass}>Terms of Service</Link>
    </nav>
  )
}

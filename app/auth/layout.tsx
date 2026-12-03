import type { Metadata } from 'next'

export const metadata: Metadata = { referrer: 'no-referrer', robots: { index: false, follow: false } }
export const dynamic = 'force-dynamic'

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="grid min-h-dvh place-items-center bg-muted/40 p-5">
      <section className="w-full max-w-sm space-y-5 rounded-xl border bg-card p-7 shadow-sm">
        <span className="text-sm font-medium text-muted-foreground">Show Tracker</span>
        {children}
      </section>
    </main>
  )
}

import Link from 'next/link'
import { Button } from '@/components/ui/button'

export default function NotFound() {
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto flex min-h-[60dvh] max-w-[var(--app-content-width)] flex-col items-center justify-center gap-3 px-4 py-8 text-center"
    >
      <h1 className="text-2xl font-headline tracking-headline">Page not found</h1>
      <p className="max-w-md text-sm text-muted-foreground">
        This page doesn’t exist or may have moved.
      </p>
      <div className="mt-1 flex flex-wrap justify-center gap-2">
        <Button asChild><Link href="/">Home</Link></Button>
        <Button asChild variant="outline"><Link href="/shows">Shows</Link></Button>
      </div>
    </main>
  )
}

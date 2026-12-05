'use client'

import { useEffect } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { PageHeader } from '@/components/PageHeader'
import { PWAFeatures } from '@/components/PWAFeatures'

export default function HomePage() {
  const router = useRouter()
  useEffect(() => {
    const fragment = window.location.hash
    if (/^#show-[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(fragment)) {
      router.replace(`/shows${fragment}`)
    }
  }, [router])

  return (
    <>
      <PageHeader title="Home" />
      <main id="main-content" tabIndex={-1} className="mx-auto max-w-4xl px-4 py-6">
        <p className="text-muted-foreground">Your dashboard is coming in a future update.</p>
        <Button asChild className="mt-4">
          <Link href="/shows">Browse shows</Link>
        </Button>
      </main>
      <PWAFeatures />
    </>
  )
}

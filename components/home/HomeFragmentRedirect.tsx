'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'

/** Legacy links such as `/#show-<uuid>` now live on the Shows page. Renders nothing. */
export function HomeFragmentRedirect() {
  const router = useRouter()
  useEffect(() => {
    const fragment = window.location.hash
    if (/^#show-[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(fragment)) {
      router.replace(`/shows${fragment}`)
    }
  }, [router])
  return null
}

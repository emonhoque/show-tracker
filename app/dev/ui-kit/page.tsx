import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { UiKit } from './UiKit'

// Development-only component showcase (docs/v2/DESIGN.md §13). It is a 404 in
// every build (`next build` / `next start`, Vercel Preview and Production),
// and the proxy only lets signed-out visitors reach it under `next dev`.
export const metadata: Metadata = {
  title: 'UI Kit (development only)',
  robots: { index: false, follow: false },
}

export default function UiKitPage() {
  if (process.env.NODE_ENV !== 'development') notFound()
  return <UiKit />
}

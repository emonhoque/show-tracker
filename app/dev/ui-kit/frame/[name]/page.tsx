import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { KitFrame } from '../../frames'
import { isFrameName } from '../../frame-names'

// One UI Kit composition rendered alone, so the kit can show it at a fixed
// viewport width inside an <iframe> (CSS media queries follow the frame, not
// the kit page). Development only, like the kit itself: 404 in every build.
export const metadata: Metadata = {
  title: 'UI Kit frame (development only)',
  robots: { index: false, follow: false },
}

export default async function KitFramePage({ params }: { params: Promise<{ name: string }> }) {
  if (process.env.NODE_ENV !== 'development') notFound()
  const { name } = await params
  if (!isFrameName(name)) notFound()
  return <KitFrame name={name} />
}

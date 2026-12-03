import { PageHeader } from '@/components/PageHeader'
import { PWAFeatures } from '@/components/PWAFeatures'
import { ReleasesFeed } from '@/components/ReleasesFeed'

export default function MusicPage() {
  return (
    <>
      <PageHeader title="Music" />
      <main className="mx-auto max-w-4xl px-4 py-6">
        <ReleasesFeed weeks={13} />
      </main>
      <PWAFeatures />
    </>
  )
}

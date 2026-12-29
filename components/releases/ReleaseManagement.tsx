'use client'

import { useEffect, useState } from 'react'
import { AdminPageViews, AdminWorkspaceLayout } from '@/components/AdminWorkspace'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { AppleMusicDirectory, initialAppleStatus } from '@/components/releases/AppleMusicTab'
import { CatalogDirectory, initialCatalogParams } from '@/components/releases/ReleaseCatalogTab'
import { SpotifyVisibilityTab } from '@/components/releases/SpotifyVisibilityTab'
import { useStartAddress } from '@/lib/hooks/use-start-address'

// MAINT-22 (AC-04): generalized Release Management. Default view is the tracked release catalog (Spotify remains the
// authoritative source for discovery, artwork and metadata). Dedicated tabs expose Spotify tracking/metadata visibility
// and full MAINT-21 Apple Music association workflows without duplicating state or hiding unlinked releases.

type ReleaseTab = 'catalog' | 'spotify' | 'apple-music'
const RELEASE_TABS: readonly ReleaseTab[] = ['catalog', 'spotify', 'apple-music']

function initialTab(params: URLSearchParams): ReleaseTab {
  const raw = params.get('tab')
  return RELEASE_TABS.includes(raw as ReleaseTab) ? (raw as ReleaseTab) : 'catalog'
}

export default function ReleaseManagement() {
  const address = useStartAddress()
  const [tab, setTab] = useState<ReleaseTab>(() => initialTab(address()))
  const [seed, setSeed] = useState(() => initialCatalogParams(address()))
  const [appleStatus] = useState(() => initialAppleStatus(address()))
  const [catalogArtistId, setCatalogArtistId] = useState(seed.artistId)
  const [catalogRefresh, setCatalogRefresh] = useState(0)

  useEffect(() => {
    const url = new URL(window.location.href)
    if (tab === 'catalog') url.searchParams.delete('tab')
    else url.searchParams.set('tab', tab)
    if (tab !== 'apple-music') url.searchParams.delete('status')
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}`)
  }, [tab])

  const openArtistInCatalog = (artistId: string) => {
    setCatalogArtistId(artistId)
    setTab('catalog')
  }

  const openNotesInCatalog = () => {
    setSeed({ q: '', type: 'all', year: '', artistId: '', issuesOnly: true })
    setCatalogArtistId('')
    setTab('catalog')
  }

  return (
    <AdminWorkspaceLayout section="release-management" title="Release Management">
      <Tabs value={tab} onValueChange={(next) => setTab(next as ReleaseTab)} className="release-tabs">
        <AdminPageViews>
          <TabsList aria-label="Release management views" className="shrink-0">
            <TabsTrigger value="catalog">Catalog</TabsTrigger>
            <TabsTrigger value="spotify">Spotify</TabsTrigger>
            <TabsTrigger value="apple-music">Apple Music</TabsTrigger>
          </TabsList>
        </AdminPageViews>

        <TabsContent value="catalog">
          <CatalogDirectory
            initial={seed}
            artistId={catalogArtistId}
            onArtistIdChange={setCatalogArtistId}
            externalRefresh={catalogRefresh}
            onAppleChanged={() => setCatalogRefresh((n) => n + 1)}
          />
        </TabsContent>

        <TabsContent value="spotify">
          <SpotifyVisibilityTab onViewArtistReleases={openArtistInCatalog} onViewNotes={openNotesInCatalog} externalRefresh={catalogRefresh} />
        </TabsContent>

        <TabsContent value="apple-music">
          <AppleMusicDirectory initialStatus={appleStatus} onChanged={() => setCatalogRefresh((n) => n + 1)} />
        </TabsContent>
      </Tabs>
    </AdminWorkspaceLayout>
  )
}

'use client'

import { useEffect, useState } from 'react'
import { AdminWorkspaceLayout } from '@/components/AdminWorkspace'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { AppleMusicDirectory } from '@/components/releases/AppleMusicTab'
import { CatalogDirectory, initialCatalogParams } from '@/components/releases/ReleaseCatalogTab'
import { SpotifyVisibilityTab } from '@/components/releases/SpotifyVisibilityTab'

// MAINT-22 (AC-04): generalized Release Management. Default view is the tracked release catalog (Spotify remains the
// authoritative source for discovery, artwork and metadata). Dedicated tabs expose Spotify tracking/metadata visibility
// and full MAINT-21 Apple Music association workflows without duplicating state or hiding unlinked releases.

type ReleaseTab = 'catalog' | 'spotify' | 'apple-music'
const RELEASE_TABS: readonly ReleaseTab[] = ['catalog', 'spotify', 'apple-music']

function initialTab(): ReleaseTab {
  if (typeof window === 'undefined') return 'catalog'
  const raw = new URLSearchParams(window.location.search).get('tab')
  return RELEASE_TABS.includes(raw as ReleaseTab) ? (raw as ReleaseTab) : 'catalog'
}

export default function ReleaseManagement() {
  const [tab, setTab] = useState<ReleaseTab>(initialTab)
  const [seed] = useState(initialCatalogParams)
  const [catalogArtistId, setCatalogArtistId] = useState(seed.artistId)
  const [catalogRefresh, setCatalogRefresh] = useState(0)

  useEffect(() => {
    const url = new URL(window.location.href)
    if (tab === 'catalog') url.searchParams.delete('tab')
    else url.searchParams.set('tab', tab)
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}`)
  }, [tab])

  const openArtistInCatalog = (artistId: string) => {
    setCatalogArtistId(artistId)
    setTab('catalog')
  }

  return (
    <AdminWorkspaceLayout section="release-management" title="Release Management" description="Every tracked release in Show Tracker: browse the catalog, inspect Spotify tracking and metadata, and manage Apple Music links.">
      <Tabs value={tab} onValueChange={(next) => setTab(next as ReleaseTab)} className="release-tabs">
        <TabsList aria-label="Release management views" className="shrink-0">
          <TabsTrigger value="catalog">Catalog</TabsTrigger>
          <TabsTrigger value="spotify">Spotify</TabsTrigger>
          <TabsTrigger value="apple-music">Apple Music</TabsTrigger>
        </TabsList>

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
          <SpotifyVisibilityTab onViewArtistReleases={openArtistInCatalog} externalRefresh={catalogRefresh} />
        </TabsContent>

        <TabsContent value="apple-music">
          <AppleMusicDirectory onChanged={() => setCatalogRefresh((n) => n + 1)} />
        </TabsContent>
      </Tabs>
    </AdminWorkspaceLayout>
  )
}

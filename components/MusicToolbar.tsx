'use client'

import Link from 'next/link'
import { ChevronRight, RefreshCw } from 'lucide-react'
import { IconButton } from '@/components/ui/button'
import { SearchField } from '@/components/ui/search-field'
import { TabsList, TabsTrigger } from '@/components/ui/tabs'

interface MusicToolbarProps {
  view: 'releases' | 'artists'
  artistCount: number | null
  refreshing: boolean
  refreshDisabled: boolean
  onRefresh: () => void
  search: string
  onSearchChange: (value: string) => void
  rangeLabel: string
  searchInputRef?: React.RefObject<HTMLInputElement | null>
}

/**
 * The Music toolbar: Releases / Artists tabs with the Bucket list link beside them, view-scoped search, Releases refresh,
 * and range label, laid out by `.music-toolbar` (app/music/music.css).
 */
export function MusicToolbar({
  view,
  artistCount,
  refreshing,
  refreshDisabled,
  onRefresh,
  search,
  onSearchChange,
  rangeLabel,
  searchInputRef,
}: MusicToolbarProps) {
  return (
    <div className="music-toolbar">
      <div className="music-subnav">
        <TabsList aria-label="Music views">
          <TabsTrigger value="releases">Releases</TabsTrigger>
          <TabsTrigger value="artists">{artistCount === null ? 'Artists' : `Artists (${artistCount})`}</TabsTrigger>
        </TabsList>
        {/* The bucket list is its own page, so it is a link beside the views, not a tab (WS-Q, Q-05). */}
        <Link href="/music/bucket-list" className="music-bucket-link">Bucket list<ChevronRight aria-hidden="true" /></Link>
      </div>
      <div className="music-tools">
        <SearchField
          ref={searchInputRef}
          value={search}
          onValueChange={onSearchChange}
          label={view === 'releases' ? 'Search releases and artists' : 'Search tracked artists'}
          wrapperClassName="min-w-0"
        />
        {view === 'releases' && (
          <IconButton
            type="button"
            variant="outline"
            label="Refresh releases"
            title="Refresh releases"
            disabled={refreshDisabled}
            onClick={onRefresh}
          >
            <RefreshCw aria-hidden="true" className={refreshing ? 'motion-safe:animate-spin' : undefined} />
          </IconButton>
        )}
      </div>
      <span className="music-range">{rangeLabel}</span>
    </div>
  )
}

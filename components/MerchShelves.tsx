'use client'

import Image from 'next/image'
import { ChevronRight, Images, Palette, Sparkles, Star } from 'lucide-react'
import Link from '@/components/PressLink'
import { MerchCategoryIcon } from '@/components/CategoryIcon'
import { useFinancialPrivacy } from '@/components/FinancialPrivacy'
import { MerchArtistFace } from '@/components/MerchArtists'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { artistPath } from '@/lib/entities'
import { formatPriceMinor, getCategoryLabel, merchOrigin } from '@/lib/merch'
import { merchShelves, type MerchArtistGroup } from '@/lib/merch-shelves'
import { revealTabbed } from '@/lib/reveal-tabbed'
import type { MerchItem } from '@/lib/types'
import './merch.css'

export function MerchFlags({ item }: { item: MerchItem }) {
  if (!item.is_signed && !item.is_limited_edition && !item.is_custom) return null
  return (
    <span className="merch-flags">
      {item.is_signed && <span><Star aria-hidden="true" className="text-warning" />Signed</span>}
      {item.is_limited_edition && <span><Sparkles aria-hidden="true" className="text-primary" />Limited</span>}
      {item.is_custom && <span><Palette aria-hidden="true" className="text-success" />Custom</span>}
    </span>
  )
}

/** One item: its photograph and as few words as name it. The whole tile opens the item. */
export function MerchTile({ item, title, caption, onOpen }: {
  item: MerchItem
  title: string
  caption: string
  onOpen: (item: MerchItem) => void
}) {
  const { revealed } = useFinancialPrivacy()
  const photos = item.images?.length ?? 0
  const price = item.purchase_price_minor ?? 0
  return (
    <button type="button" className="merch-tile" data-merch-item={item.id} onClick={() => onOpen(item)}>
      <span className="merch-photo">
        {photos > 0
          ? <Image src={item.images![0].image_url} alt="" fill sizes="(max-width: 759px) 50vw, 240px" />
          : <MerchCategoryIcon category={item.category} />}
        {photos > 1 && <Badge variant="overlay" className="merch-photo-count"><Images aria-hidden="true" />{photos}<span className="sr-only"> photos</span></Badge>}
      </span>
      <span className="merch-tile-name">{title}</span>
      <span className="merch-tile-caption">{caption}{item.quantity > 1 && ` · Qty ${item.quantity}`}</span>
      <MerchFlags item={item} />
      {/* A concealed amount is not drawn at all, not even as a bar: the page shows photographs. */}
      {revealed && price > 0 && <span className="merch-tile-price">{formatPriceMinor(price)}</span>}
    </button>
  )
}

function ArtistHeading({ group }: { group: MerchArtistGroup }) {
  const { name, image, items, artistId } = group
  const text = (
    <>
      <MerchArtistFace name={name} image={image} />
      <span className="merch-shelf-text">
        <span className="merch-shelf-name">{name}</span>
        <span className="merch-shelf-count">{items.length} {items.length === 1 ? 'item' : 'items'}</span>
      </span>
    </>
  )
  return (
    <h2 className="merch-shelf-heading">
      {artistId ? <Link href={artistPath({ id: artistId })}>{text}<ChevronRight aria-hidden="true" /></Link> : <span>{text}</span>}
    </h2>
  )
}

/**
 * The collection (FT-0386). A shelf for every artist with several items, the largest first; everyone with one item shares the section
 * after them, where the artist's name is the title. With one artist chosen, that artist's items alone, whatever their number.
 */
export function MerchShelves({ groups, single = false, onOpen, undecided }: {
  groups: readonly MerchArtistGroup[]
  /** One artist is chosen. */
  single?: boolean
  onOpen: (item: MerchItem) => void
  undecided?: boolean
}) {
  const { shelves, singles } = single ? { shelves: groups, singles: [] } : merchShelves(groups)
  return (
    <div className="merch-shelves" data-single={single || undefined} data-undecided={undecided ? 'merch' : undefined}>
      {shelves.map((group) => (
        <section key={group.key} className="merch-shelf" style={{ '--items': Math.min(group.items.length, 6) } as React.CSSProperties}>
          <ArtistHeading group={group} />
          <div className="merch-shelf-items" onKeyUp={revealTabbed}>
            {group.items.map((item) => (
              <MerchTile key={item.id} item={item} title={item.name} caption={merchOrigin(item) ?? getCategoryLabel(item.category)} onOpen={onOpen} />
            ))}
          </div>
        </section>
      ))}
      {singles.length > 0 && (
        <section className="merch-singles">
          <h2 className="merch-singles-title">One from each</h2>
          <div className="merch-grid">
            {singles.map(({ key, name, items: [item] }) => <MerchTile key={key} item={item} title={name} caption={item.name} onOpen={onOpen} />)}
          </div>
        </section>
      )}
    </div>
  )
}

/** The page's shape while the collection loads: the row of artists, then photographs. */
export function MerchShelvesSkeleton() {
  return (
    <div className="merch-layout" aria-hidden="true">
      <div className="merch-artists">
        {Array.from({ length: 6 }, (_, index) => (
          <span key={index} className="merch-artist"><Skeleton className="size-[62px] rounded-full" /><Skeleton className="h-3.5 w-12 rounded-chip" /></span>
        ))}
      </div>
      <div className="merch-grid">
        {Array.from({ length: 6 }, (_, index) => (
          <div key={index} className="merch-tile">
            <Skeleton className="aspect-square w-full rounded-card" />
            <Skeleton className="mt-2 h-4 w-3/4 rounded-chip" />
            <Skeleton className="mt-1.5 h-3.5 w-1/2 rounded-chip" />
          </div>
        ))}
      </div>
    </div>
  )
}

'use client'

import { useState } from 'react'
import Image from 'next/image'
import { ChevronRight, Edit, Trash2 } from 'lucide-react'
import Link from '@/components/PressLink'
import { MerchCategoryIcon } from '@/components/CategoryIcon'
import { PrivacyToggle, PrivateValue } from '@/components/FinancialPrivacy'
import { ImageModal } from '@/components/ImageModal'
import { MerchFlags } from '@/components/MerchShelves'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, focusDialogTitle } from '@/components/ui/dialog'
import { artistPath } from '@/lib/entities'
import { formatPriceMinor, getCategoryLabel, merchConditionLabel, PURCHASE_SOURCES } from '@/lib/merch'
import { showDay } from '@/lib/show-calendar'
import { showPath } from '@/lib/show-share'
import type { MerchItem } from '@/lib/types'
import './merch.css'

/** A calendar day (`2026-12-02`) in words. It has no clock, so no time zone may move it. */
const day = (value: string) => new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${value.slice(0, 10)}T00:00:00Z`))

/** Everything saved about one item, to read (FT-0386). Changing it is one press away and nothing here is a form. */
export function MerchItemDialog({ item, open, onOpenChange, onEdit, onDelete, onCloseAutoFocus }: {
  /** Stays given while the dialog closes, so its content does not vanish first. */
  item: MerchItem | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onEdit: (item: MerchItem) => void
  onDelete: (item: MerchItem) => void
  onCloseAutoFocus?: (event: Event) => void
}) {
  return (
    <Dialog open={open && item !== null} onOpenChange={onOpenChange}>
      {item && (
        <DialogContent size="complex" className="merch-item" onOpenAutoFocus={focusDialogTitle} onCloseAutoFocus={onCloseAutoFocus}>
          <DialogHeader>
            <DialogTitle tabIndex={-1}>{item.name}</DialogTitle>
            <DialogDescription>{item.artist?.artist_name ?? item.artist_name}</DialogDescription>
          </DialogHeader>
          <DialogBody>
            {/* The key gives each item its first photograph again. */}
            <ItemPhotos key={item.id} item={item} />
            <ItemFacts item={item} />
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" className="text-danger hover:bg-danger/10" onClick={() => onDelete(item)}><Trash2 aria-hidden="true" />Delete</Button>
            <Button type="button" onClick={() => onEdit(item)}><Edit aria-hidden="true" />Edit</Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  )
}

function ItemPhotos({ item }: { item: MerchItem }) {
  const [shown, setShown] = useState(0)
  const [enlarged, setEnlarged] = useState(false)
  const photos = item.images ?? []
  const photo = photos[shown] ?? photos[0]
  if (!photo) return <div className="merch-item-photos"><div className="merch-photo"><MerchCategoryIcon category={item.category} /></div></div>
  return (
    <div className="merch-item-photos">
      <button type="button" className="merch-photo merch-photo-open" aria-label={`Enlarge photo of ${item.name}`} onClick={() => setEnlarged(true)}>
        <Image src={photo.image_url} alt="" fill sizes="(max-width: 639px) 100vw, 440px" />
      </button>
      {photos.length > 1 && (
        <div role="group" aria-label="Photos" className="merch-item-thumbs">
          {photos.map((entry, index) => (
            <button key={entry.id} type="button" className="merch-photo" aria-pressed={entry === photo} aria-label={`Photo ${index + 1} of ${photos.length}`} onClick={() => setShown(index)}>
              <Image src={entry.image_url} alt="" fill sizes="64px" />
            </button>
          ))}
        </div>
      )}
      <ImageModal open={enlarged} onOpenChange={setEnlarged} src={photo.image_url} alt={item.name} images={photos.map((entry) => entry.image_url)} start={photos.indexOf(photo)} />
    </div>
  )
}

function ItemFacts({ item }: { item: MerchItem }) {
  const { show, artist_id: artistId } = item
  const source = PURCHASE_SOURCES.find(({ value }) => value === item.purchase_source)?.label
  const price = item.purchase_price_minor ?? 0
  const facts: [string, React.ReactNode][] = [
    ['Category', getCategoryLabel(item.category)],
    ['Variant', item.variant],
    ['Quantity', item.quantity > 1 ? item.quantity : null],
    ['Condition', merchConditionLabel(item)],
    ['Source', source],
    ['Bought on', item.purchase_date ? day(item.purchase_date) : null],
    ['Price', price > 0 ? <span className="merch-item-price"><PrivateValue size="sm">{formatPriceMinor(price)}</PrivateValue><PrivacyToggle subject="price" iconOnly /></span> : null],
  ]
  return (
    <div className="merch-item-facts">
      <MerchFlags item={item} />
      {(artistId || show) && (
        <ul className="merch-item-links">
          {show && (
            <li><Link href={showPath({ id: show.id })}>
              <span><span className="merch-item-link-title">{show.title}</span>{day(showDay(show.date_time, show.zone?.time_zone))} · {show.venue}</span><ChevronRight aria-hidden="true" />
            </Link></li>
          )}
          {artistId && (
            <li><Link href={artistPath({ id: artistId })}>
              <span><span className="merch-item-link-title">{item.artist?.artist_name ?? item.artist_name}</span>Artist page</span><ChevronRight aria-hidden="true" />
            </Link></li>
          )}
        </ul>
      )}
      <dl>
        {facts.filter(([, value]) => value).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      {item.notes && (
        <div className="merch-item-notes">
          <h3>Notes</h3>
          <p>{item.notes}</p>
        </div>
      )}
    </div>
  )
}

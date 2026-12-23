'use client'

import { useState } from 'react'
import Image from 'next/image'
import { ImageModal } from '@/components/ImageModal'
import { PrivateValue } from '@/components/FinancialPrivacy'
import { getCategoryLabel, formatPriceMinor } from '@/lib/merch'
import { MerchCategoryIcon } from '@/components/CategoryIcon'
import { Badge } from '@/components/ui/badge'
import { IconButton } from '@/components/ui/button'
import { MerchItem } from '@/lib/types'
import { Edit, Trash2, MoreVertical, Star, Sparkles, Palette, Images, Ticket } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from '@/components/ui/dropdown-menu'
import './merch.css'

interface MerchCardProps {
  item: MerchItem
  onEdit?: (item: MerchItem) => void
  onDelete?: (itemId: string, itemName: string) => void
}

export function MerchCard({ item, onEdit, onDelete }: MerchCardProps) {
  const [imageModalOpen, setImageModalOpen] = useState(false)

  const primaryImage = item.images && item.images.length > 0 ? item.images[0].image_url : null
  const imageCount = item.images?.length ?? 0
  const hasPrice = item.purchase_price_minor != null && item.purchase_price_minor > 0

  const flags = (
    <div className="merch-card-flags">
      {item.is_signed && (
        <Badge variant="overlay" className="[&_svg]:text-warning">
          <Star aria-hidden="true" /> Signed
        </Badge>
      )}
      {item.is_limited_edition && (
        <Badge variant="overlay" className="[&_svg]:text-primary">
          <Sparkles aria-hidden="true" /> Limited
        </Badge>
      )}
      {item.is_custom && (
        <Badge variant="overlay" className="[&_svg]:text-success">
          <Palette aria-hidden="true" /> Custom
        </Badge>
      )}
    </div>
  )

  return (
    <>
      <article className="merch-card" data-merch-item={item.id}>
        {primaryImage ? (
          <button
            type="button"
            className="merch-card-media"
            onClick={() => setImageModalOpen(true)}
            aria-label={`View ${imageCount > 1 ? `${imageCount} photos` : 'photo'} of ${item.name}`}
          >
            <Image
              src={primaryImage}
              alt=""
              fill
              sizes="(max-width: 640px) 50vw, 240px"
            />
            {flags}
            {imageCount > 1 && (
              <Badge variant="overlay" className="absolute bottom-2 right-2" aria-hidden="true">
                <Images /> {imageCount}
              </Badge>
            )}
          </button>
        ) : (
          <div className="merch-card-media merch-card-media-static">
            <div className="merch-card-placeholder" aria-hidden="true">
              <MerchCategoryIcon category={item.category} className="size-12 text-muted-foreground/60" />
            </div>
            {flags}
          </div>
        )}

        <div className="merch-card-body">
          <div className="merch-card-head">
            <div className="min-w-0">
              <h3 className="merch-card-name">{item.name}</h3>
              <p className="merch-card-artist">{item.artist_name}</p>
            </div>
            {(onEdit || onDelete) && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <IconButton label={`More options for ${item.name}`} size="icon" className="merch-card-menu text-muted-foreground">
                    <MoreVertical />
                  </IconButton>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {onEdit && (
                    <DropdownMenuItem onClick={() => onEdit(item)}>
                      <Edit />
                      Edit
                    </DropdownMenuItem>
                  )}
                  {onDelete && (
                    <DropdownMenuItem
                      variant="destructive"
                      onClick={() => onDelete(item.id, item.name)}
                    >
                      <Trash2 />
                      Delete
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>

          <div className="merch-card-tags">
            <Badge>
              <MerchCategoryIcon category={item.category} />
              {getCategoryLabel(item.category)}
            </Badge>
            {item.variant && <span className="text-xs font-semibold text-muted-foreground">{item.variant}</span>}
          </div>

          {item.show && (
            <p className="merch-card-show">
              <Ticket aria-hidden="true" />
              <span>{item.show.title} · {item.show.venue}</span>
            </p>
          )}

          {(hasPrice || item.quantity > 1) && (
            <div className="merch-card-foot">
              {hasPrice ? (
                <span className="merch-card-price">
                  <PrivateValue size="sm">{formatPriceMinor(item.purchase_price_minor as number)}</PrivateValue>
                </span>
              ) : (
                <span />
              )}
              {item.quantity > 1 && <span className="merch-card-qty">Qty {item.quantity}</span>}
            </div>
          )}
        </div>
      </article>

      {primaryImage && (
        <ImageModal
          open={imageModalOpen}
          onOpenChange={setImageModalOpen}
          src={primaryImage}
          alt={item.name}
          images={item.images?.map(img => img.image_url)}
        />
      )}
    </>
  )
}

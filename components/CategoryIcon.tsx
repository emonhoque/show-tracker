import {
  BedDouble,
  Car,
  CircleParking,
  Crown,
  Disc3,
  Flag,
  Gem,
  Image as ImageIcon,
  Package,
  Pin,
  Plane,
  Shirt,
  Sticker,
  Ticket,
  Utensils,
  Gift,
  Globe,
  Mic2,
  Repeat2,
  type LucideIcon,
} from 'lucide-react'

/**
 * Application icons for the data categories that previously used decorative
 * emoji. One lucide icon per category, drawn at the caller's size and colour
 * (`currentColor`), so they follow the theme and read at 16px. Unknown
 * values fall back to the generic package icon. Always decorative: the
 * category's text label is what names it.
 */
const costIcons: Record<string, LucideIcon> = {
  ticket: Ticket,
  travel: Plane,
  merch: Shirt,
  food_drink: Utensils,
  lodging: BedDouble,
  parking: CircleParking,
  rideshare: Car,
  other: Package,
}

const merchIcons: Record<string, LucideIcon> = {
  shirt: Shirt,
  hoodie: Shirt,
  vinyl: Disc3,
  poster: ImageIcon,
  hat: Crown,
  pin: Pin,
  sticker: Sticker,
  flag: Flag,
  jersey: Shirt,
  jacket: Shirt,
  accessory: Gem,
  other: Package,
}

const sourceIcons: Record<string, LucideIcon> = {
  concert: Mic2,
  online: Globe,
  resale: Repeat2,
  gift: Gift,
  other: Package,
}

type IconProps = { className?: string }

export function CostCategoryIcon({ category, className }: IconProps & { category: string }) {
  const Icon = costIcons[category] ?? Package
  return <Icon aria-hidden="true" className={className} />
}

export function MerchCategoryIcon({ category, className }: IconProps & { category: string }) {
  const Icon = merchIcons[category] ?? Package
  return <Icon aria-hidden="true" className={className} />
}

export function PurchaseSourceIcon({ source, className }: IconProps & { source: string }) {
  const Icon = sourceIcons[source] ?? Package
  return <Icon aria-hidden="true" className={className} />
}

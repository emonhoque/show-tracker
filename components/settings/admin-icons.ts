import { Compass, Database, Disc3, FileUp, Gauge, History, KeyRound, Layers, MapPin, MessageCircleWarning, Mic2, Palette, Plug, Shield, Ticket, UserRoundPlus, type LucideIcon } from 'lucide-react'
import type { AdministrationSection } from '@/lib/settings-sections'

/** One icon per administrative destination, shared by the sidebar and the phone directory (MAINT-22, 22E). */
export const administrationIcons: Record<AdministrationSection, LucideIcon> = {
  corrections: MessageCircleWarning,
  'show-management': Ticket,
  'artist-management': Mic2,
  'release-management': Disc3,
  'venue-management': MapPin,
  'group-management': Layers,
  'bulk-import': FileUp,
  registration: UserRoundPlus,
  access: KeyRound,
  explore: Compass,
  studio: Palette,
  'secret-badges': Shield,
  integrations: Plug,
  'data-management': Database,
  infrastructure: Gauge,
  'audit-log': History,
}

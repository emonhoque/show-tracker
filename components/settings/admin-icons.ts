import { CalendarDays, Database, Disc3, FileUp, History, Layers, MapPin, Mic2, Plug, Shield, UserRoundPlus, type LucideIcon } from 'lucide-react'
import type { AdministrationSection } from '@/lib/settings-sections'

/** One icon per administrative destination, shared by the sidebar and the phone directory (MAINT-22, 22E). */
export const administrationIcons: Record<AdministrationSection, LucideIcon> = {
  'show-management': CalendarDays,
  'artist-management': Mic2,
  'release-management': Disc3,
  'venue-management': MapPin,
  'group-management': Layers,
  'bulk-import': FileUp,
  registration: UserRoundPlus,
  'secret-badges': Shield,
  integrations: Plug,
  'data-management': Database,
  'audit-log': History,
}

// Show announcements on Discord are posted only when an administrator asks (MIG-184). The bot posts them; the app only records the request.
export interface AnnouncementJob { id: string; status: 'pending' | 'claiming' | 'sent' | 'failed' | 'uncertain'; requested_at?: string | null; sent_at: string | null }

/** `available`: the bot for announcements has run at least once. `online`: it asked for work within the last hour. */
export interface AnnouncementState { available: boolean; online: boolean; channel: boolean; upcoming: boolean; job: AnnouncementJob | null }

export interface AnnouncementRequest { result: 'requested' | 'waiting' | 'announced' | 'uncertain'; job: AnnouncementJob }

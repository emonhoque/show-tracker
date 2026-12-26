/** A badge that waits for an administrator's answer, as the browser gets it (FT-0404). */
export interface HeldBadge {
  id: string
  member: string | null
  badge: string
  scope_year: number | null
  /** Null while nobody answered. A yes can not be taken back, a no can. */
  awarded: boolean | null
  shows: string[]
}

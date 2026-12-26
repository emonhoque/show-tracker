/** Quiet hours as the Settings Board draws and says them. Times are `HH:MM` on the member's own clock; the end is not quiet any more. */
export interface QuietHours { start: string; end: string }

const minutes = (time: string) => {
  const [hour, minute] = time.split(':').map(Number)
  return hour * 60 + minute
}

/** For each of the day's 24 hours, whether push is held back at half past. Quiet hours usually run over midnight. */
export function quietHours(quiet: QuietHours | null): boolean[] {
  return Array.from({ length: 24 }, (_, hour) => {
    if (!quiet) return false
    const [start, end, now] = [minutes(quiet.start), minutes(quiet.end), hour * 60 + 30]
    return start <= end ? now >= start && now < end : now >= start || now < end
  })
}

const clock = (time: string) => {
  const total = minutes(time), hour = Math.floor(total / 60), rest = total % 60
  return `${hour % 12 || 12}${rest ? `:${String(rest).padStart(2, '0')}` : ''} ${hour < 12 ? 'AM' : 'PM'}`
}

/** `10 PM to 8 AM`. */
export const quietText = ({ start, end }: QuietHours) => `${clock(start)} to ${clock(end)}`

import type { User } from '@supabase/supabase-js'
import { z } from 'zod'

const googlePhoto = z.url({
  protocol: /^https$/,
  hostname: /^(?:[a-z0-9-]+\.)+googleusercontent\.com$/,
}).max(2048)

export function getGoogleAvatar(user: User): string | null {
  const identity = user.identities?.find((item) => item.provider === 'google')
  const photo = googlePhoto.safeParse(identity?.identity_data?.picture ?? identity?.identity_data?.avatar_url)
  if (!photo.success) return null
  const url = new URL(photo.data)
  return url.username || url.password || url.port ? null : photo.data
}

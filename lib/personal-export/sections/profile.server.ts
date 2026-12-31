import 'server-only'
import { trustedAvatarUrl } from '@/lib/avatar-url'
import { readOwn, type ReadSection } from '@/lib/personal-export/own.server'
import { normalizeThemePreferences, themeRegistry, defaultThemeId } from '@/lib/theme-registry'

const APPEARANCE = { light: 'Light', dark: 'Dark', system: 'Same as the device' }

export const readProfileSection: ReadSection = async (own) => {
  const [{ data, error }, usernames, active] = await Promise.all([
    own.db.from('profiles').select('display_name, username, pronouns, bio, avatar_url, created_at, theme_id, appearance_mode').eq('id', own.userId).single(),
    readOwn<{ username: string; claimed_at: string }>(own, 'member_usernames', 'username, claimed_at', ['username']),
    // FT-0416. The table is out of reach for a member: the function gives the caller's own time and nobody else's.
    own.db.rpc('my_last_active'),
  ])
  if (error) throw new Error('Could not read the profile', { cause: error })
  if (active.error) throw new Error('Could not read the last activity', { cause: active.error })
  const theme = normalizeThemePreferences(data)
  return {
    title: 'Profile',
    tables: [
      {
        key: 'profile', title: 'Profile', single: true,
        columns: [{ key: 'name', label: 'Name' }, { key: 'username', label: 'Username' }, { key: 'pronouns', label: 'Pronouns' }, { key: 'bio', label: 'About' },
          { key: 'picture', label: 'Picture', kind: 'link' }, { key: 'member_since', label: 'Member since', kind: 'moment' }, { key: 'last_active', label: 'Last active', kind: 'moment' }, { key: 'theme', label: 'Theme' }, { key: 'appearance', label: 'Appearance' }],
        rows: [{ name: data.display_name, username: data.username, pronouns: data.pronouns, bio: data.bio, picture: trustedAvatarUrl(data.avatar_url), member_since: data.created_at, last_active: active.data as string | null,
          theme: themeRegistry[theme.theme_id ?? defaultThemeId].label, appearance: APPEARANCE[theme.appearance_mode] }],
      },
      {
        key: 'usernames', title: 'Usernames you have used', columns: [{ key: 'username', label: 'Username' }, { key: 'since', label: 'Since', kind: 'moment' }],
        rows: usernames.sort((a, b) => a.claimed_at.localeCompare(b.claimed_at)).map((row) => ({ username: row.username, since: row.claimed_at })),
      },
    ],
  }
}

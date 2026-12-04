export const avatarMimeTypes = ['image/jpeg', 'image/png', 'image/webp'] as const
export type AvatarMimeType = typeof avatarMimeTypes[number]
export const maxAvatarBytes = 4 * 1024 * 1024

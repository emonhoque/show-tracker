// Words both versions of the package share.
export const GROUP_TYPES = ['tour', 'festival', 'other'] as const
export const posterPathPattern = /^posters\/[^/\\:*?"<>|\u0000-\u001f]{1,120}\.(?:jpe?g|png|webp)$/i

export const fileWords = (title: string, fallback: string) => title.normalize('NFKD').replace(/\p{M}+/gu, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase().slice(0, 60) || fallback
/** One show is named after itself, several after the day. */
export const packageFileName = (titles: readonly string[], day: string) => (titles.length === 1 ? `show-${fileWords(titles[0], 'export')}.json` : `show-package-${day}.json`)

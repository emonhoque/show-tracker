// Validation shared by the poster and merchandise image uploads. The client-declared
// MIME type is not trusted on its own: the extension comes from a fixed map (never from
// the file name, which could carry path characters) and the leading bytes must match
// (matchesImageSignature, lib/image-file.ts).

const extensions = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
} as const

export const allowedUploadTypes = Object.keys(extensions)

export function imageExtensionFor(type: string): string | null {
  return Object.hasOwn(extensions, type) ? extensions[type as keyof typeof extensions] : null
}

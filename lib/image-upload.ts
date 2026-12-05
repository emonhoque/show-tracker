// Validation shared by the poster and merchandise image uploads. The client-declared
// MIME type is not trusted on its own: the extension comes from a fixed map (never from
// the file name, which could carry path characters) and the leading bytes must match.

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

export function matchesImageSignature(head: Uint8Array, type: string): boolean {
  const ext = imageExtensionFor(type)
  const bytes = Buffer.from(head)
  switch (ext) {
    case 'jpg':
      return bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))
    case 'png':
      return bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    case 'webp':
      return bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP'
    default:
      return false
  }
}

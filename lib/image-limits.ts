// The ONE upload payload budget for poster and merchandise images (Bundle 7B, WP-A). Client-safe: no imports.
//
// Three different sizes, kept apart on purpose. All are BYTES with exact definitions:
//   1. MAX_ORIGINAL_IMAGE_BYTES   what the browser accepts from the member: 20 MiB = 20,971,520 bytes ("20 MB"), the same as a
//                                 profile photo. An iPhone hands over a JPEG several times larger than the stored HEIC photo.
//   2. MAX_UPLOAD_IMAGE_BYTES     what is transmitted to and accepted by the server: 4,000,000 bytes (decimal). Larger originals are
//                                 resized or recompressed in the browser first.
//   3. PLATFORM_REQUEST_BODY_BYTES  the hosting platform's complete request-body limit: Vercel Functions document 4.5 MB.
//                                 The smaller (decimal) reading, 4,500,000 bytes, is assumed so a binary reading can only help.
// The processed budget plus the multipart envelope (boundary, headers, field names) must stay below the platform limit.

export const MAX_ORIGINAL_IMAGE_BYTES = 20 * 1024 * 1024
export const PLATFORM_REQUEST_BODY_BYTES = 4_500_000
export const MAX_UPLOAD_IMAGE_BYTES = 4_000_000
/** Room allowed for the multipart envelope around the file. Real overhead is a few hundred bytes. */
export const MULTIPART_ALLOWANCE_BYTES = 65_536
/** The largest complete upload request a route accepts (checked from Content-Length before the body is read). */
export const MAX_UPLOAD_REQUEST_BYTES = MAX_UPLOAD_IMAGE_BYTES + MULTIPART_ALLOWANCE_BYTES

/** Pixel bounds for a decodable image (the same as the Bulk Import contract). */
export const MAX_IMAGE_SIDE = 10_000
export const MAX_IMAGE_PIXELS = 50_000_000

/** What the member is told. "MB" here means the byte counts above (20 MiB original, 4,000,000-byte processed). */
export const ORIGINAL_LIMIT_LABEL = '20 MB'
export const UPLOAD_LIMIT_LABEL = '4 MB'
/**
 * The `accept` list of every image picker. Never `image/*`: with it an iPhone hands over the original HEIC photo, which
 * cannot be uploaded; with these types listed it converts the photo to JPEG first.
 */
export const IMAGE_ACCEPT = 'image/jpeg,image/png,image/webp'
export const UPLOAD_HINT = `JPEG, PNG, WebP (up to ${ORIGINAL_LIMIT_LABEL}; large images are resized automatically)`

/**
 * The only server messages the upload routes produce for a refused upload. The browser shows a server message
 * only when it is exactly one of these; anything else is replaced by a message chosen from the HTTP status.
 */
export const UPLOAD_SERVER_MESSAGES = {
  noFile: 'No file provided',
  unknownKind: 'That image cannot be uploaded here. Reload the page and try again.',
  invalidType: 'Invalid file type. Only JPEG, PNG, and WebP images are allowed.',
  tooLarge: `The image is too large to upload (${UPLOAD_LIMIT_LABEL} maximum after resizing).`,
  notReceived: 'The image did not arrive. Choose it again, then retry.',
  notAnImage: 'The file contents do not match an allowed image type.',
  unavailable: 'Uploads are unavailable right now',
  notCounted: 'Images cannot be uploaded right now. Nothing was uploaded. Try again in a moment.',
  tooMany: 'You have uploaded a lot of images. Try again later, or ask an administrator.',
} as const

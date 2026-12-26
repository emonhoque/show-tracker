// The importer's limits, kept apart from the zod contract so that browser code which only needs a number does not
// download zod. lib/show-import/contract.ts re-exports them; it stays the one authoritative import contract.
import { MAX_IMAGE_PIXELS, MAX_IMAGE_SIDE, MAX_UPLOAD_IMAGE_BYTES } from '@/lib/image-limits'

const MiB = 1024 * 1024

/** Every limit the importer enforces. Quoted by the instructions and the reference; checked in browser and server. */
export const IMPORT_LIMITS = {
  /** The ZIP or JSON file the administrator chooses. Read in the browser only; never uploaded. */
  packageBytes: 60 * MiB,
  manifestBytes: 1 * MiB,
  /** Archive entries, folders and ignored system files included. */
  archiveEntries: 160,
  posterFiles: 100,
  /** One poster as stored in the archive, uncompressed. */
  posterBytes: 15 * MiB,
  /** Everything extracted from one archive. */
  extractedBytes: 200 * MiB,
  /** Uncompressed to compressed size, for entries of 64 KiB or more. */
  compressionRatio: 100,
  shows: 100,
  venues: 100,
  artists: 500,
  groups: 50,
  lineup: 200,
  reviewFlags: 10,
  /** Poster pixel bounds (either side, and in total). */
  imageSide: MAX_IMAGE_SIDE,
  imagePixels: MAX_IMAGE_PIXELS,
  /** One poster upload request: the shared processed-image budget (lib/image-limits.ts), below Vercel's 4.5 MB function request limit. Larger posters are scaled down first. */
  uploadBytes: MAX_UPLOAD_IMAGE_BYTES,
  /** The longest side of a stored poster. */
  storedEdge: 4096,
} as const

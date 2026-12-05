import 'server-only'
import { describeBlobProblem, isTrustedBlobHost, resolveBlobWriteTarget } from '@/lib/blob-store'

/** Refusal to write to Blob. The message names the problem, never a value. */
export class BlobTargetError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BlobTargetError'
  }
}

/**
 * The only way to obtain a Blob write token. Throws unless the configured token
 * belongs to the trusted store, so every stored URL passes the read allow-list.
 */
export function getBlobWriteTarget(): { token: string; storeId: string; host: string } {
  const token = process.env.BLOB_READ_WRITE_TOKEN
  const target = resolveBlobWriteTarget(token)
  if (!target.ok) throw new BlobTargetError(describeBlobProblem(target.problem))
  return { token: token as string, storeId: target.storeId, host: target.host }
}

/** True only for an https URL inside the trusted store. */
export function isManagedBlobUrl(value: string | null | undefined): value is string {
  const url = value ? URL.parse(value) : null
  return Boolean(url) && url!.protocol === 'https:' && isTrustedBlobHost(url!.hostname)
}

/** True when the upload landed in the store the guard approved. */
export function uploadLandedInTarget(uploadedUrl: string, host: string): boolean {
  return URL.parse(uploadedUrl)?.host === host
}

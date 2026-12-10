// Deterministic identifiers for the V1 import (WP-10).
//
// Rule: an entity that already has a valid V1 UUID keeps it. An entity V1 never had (a lineup entry, a venue, an
// artist identity created from a lineup) gets a version-5 UUID derived from a fixed namespace and a typed source key,
// so the same snapshot and manifests always produce the same identifiers and a rehearsal can be compared with the next.
import { createHash } from 'node:crypto'

// Fixed, random-looking namespace for this importer. Changing it changes every derived identifier; it is part of the
// pipeline version (see PIPELINE_VERSION in index.mjs).
export const IMPORT_NAMESPACE = '6f1d2c0e-5b7a-4e0c-9a54-3c7f1b8d2a11'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export const isUuid = (value) => typeof value === 'string' && UUID_RE.test(value)

export function uuidV5(name, namespace = IMPORT_NAMESPACE) {
  const ns = Buffer.from(namespace.replace(/-/g, ''), 'hex')
  const hash = createHash('sha1').update(ns).update(Buffer.from(name, 'utf8')).digest()
  hash[6] = (hash[6] & 0x0f) | 0x50
  hash[8] = (hash[8] & 0x3f) | 0x80
  const hex = hash.subarray(0, 16).toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

// A typed key: the entity type and each part, joined by a separator that cannot occur in a UUID or a slot number.
export const derivedId = (type, ...parts) => uuidV5([type, ...parts].join('\u001f'))

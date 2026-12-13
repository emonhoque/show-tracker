// Outside Demo Mode builds, next.config.ts resolves '@electric-sql/pglite' (and the extensions the demo loads) to this
// module, so production and Preview bundles never contain the demo database engine (TD-01b). Nothing reaches it there:
// the demo code that imports PGlite only runs when isDemoMode() is true, which a non-demo build refuses.
const disabled = () => { throw new Error('The demo database is not part of this build') }

export class PGlite {
  constructor() { disabled() }
  static create(): never { return disabled() }
}

export const pgcrypto = {}
export const uuid_ossp = {}
export const unaccent = {}

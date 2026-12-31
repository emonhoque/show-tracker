import 'server-only'
import { createHash } from 'node:crypto'
import { uuidParam } from '@/lib/api-schemas'
import { CREATE_KEY_HEADER } from '@/lib/create-once'

// The server's half of lib/create-once.ts. The key a form gave its new record goes to the database with the insert, where it decides the id
// of the row together with the account (private.name_created_record). The same request sent again is therefore refused as a duplicate key,
// and is answered with the record of the first one.

export interface CreateRequest { key: string; user: string }

/** The key this request names for its new record; null for a request without one, which creates a record as before. */
export function createRequest(request: Request, userId: string): CreateRequest | null {
  const key = uuidParam.safeParse(request.headers.get(CREATE_KEY_HEADER))
  return key.success ? { key: key.data.toLowerCase(), user: userId } : null
}

/** The insert, or the function that makes it, with the key. */
export function once<Query extends { setHeader(name: string, value: string): Query }>(query: Query, create: CreateRequest | null): Query {
  return create ? query.setHeader(CREATE_KEY_HEADER, create.key) : query
}

/** The id of the record that this same request made earlier, when that is why its insert into `table` was refused. */
export function madeBefore(table: string, error: { code?: string; message?: string } | null, create: CreateRequest | null): string | null {
  if (!create || error?.code !== '23505' || !error.message?.includes(`"${table}_pkey"`)) return null
  const hash = createHash('md5').update(`${create.user}:${table}:${create.key}`).digest('hex')
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20)}`
}

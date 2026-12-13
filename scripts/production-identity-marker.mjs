#!/usr/bin/env node
// AB-4: the reviewed setup step for V2 Prod's deployment identity marker (private.deployment_identity, MIG-060, baseline r1).
//
//   node scripts/production-identity-marker.mjs --project-ref-sha256 <64 hex: V2 Prod's project hash, recorded at R-22>
//
// Runs locally and connects to nothing. It generates a random owner token, prints it ONCE (store it in the password manager; it is never
// written to a file), and prints:
//   - identityTokenSha256, the value for the production authorization record;
//   - the SQL the owner runs ONCE on V2 Prod as the database owner (`postgres`), after R-27 and before the R-28 dry run (declared C1
//     provisioning): one insert of the single row, in a transaction that refuses to run if a row already exists;
//   - a read-back query (hashes only).
// The row is write-once (trigger deployment_identity_write_once): a wrong row cannot be corrected in place; it means recreating V2 Prod.
// V1's and development's project hashes are refused. Nothing printed here is a credential except the token line.
import { randomBytes } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { BLOCKED_V1_PROJECT_HASHES, DEVELOPMENT_PROJECT_HASHES, sha256Text } from './lib/v1-import/production-authorization.mjs'

const HEX64 = /^[0-9a-f]{64}$/

export const READ_BACK_SQL = 'select environment, project_ref_sha256, token_sha256, recorded_at from private.deployment_identity;'

/** Pure: the setup for one project hash and one token. Throws on anything that is not a production project hash. */
export function markerSetup({ projectRefSha256, token }) {
  const p = String(projectRefSha256 ?? '').trim()
  if (!HEX64.test(p)) throw new Error('--project-ref-sha256 must be 64 lowercase hex characters (the full hash recorded at R-22, not the prefix).')
  if (BLOCKED_V1_PROJECT_HASHES.has(p)) throw new Error('That is V1\'s project hash. Refused.')
  if (DEVELOPMENT_PROJECT_HASHES.has(p)) throw new Error('That is hosted development\'s project hash. Refused.')
  if (!/^[0-9a-f]{64}$/.test(String(token ?? ''))) throw new Error('The token must be 64 hex characters.')
  const tokenSha256 = sha256Text(token)
  const sql = [
    '-- V2 Prod deployment identity marker (AB-4). Run ONCE, as postgres, on V2 Prod only. Hashes only; no credential.',
    'begin;',
    "do $$ begin if exists (select 1 from private.deployment_identity) then raise exception 'a deployment identity marker already exists: stop, do not retry'; end if; end $$;",
    `insert into private.deployment_identity (environment, project_ref_sha256, token_sha256) values ('production', '${p}', '${tokenSha256}');`,
    'commit;',
  ].join('\n')
  return { projectRefSha256: p, tokenSha256, sql, readBackSql: READ_BACK_SQL }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const argv = process.argv.slice(2)
  const i = argv.indexOf('--project-ref-sha256')
  if (argv.length !== 2 || i !== 0) { console.error('usage: node scripts/production-identity-marker.mjs --project-ref-sha256 <64 hex>'); process.exitCode = 1 }
  else {
    const token = randomBytes(32).toString('hex')
    try {
      const s = markerSetup({ projectRefSha256: argv[1], token })
      console.log('OWNER TOKEN (store it in the password manager now; it is shown once and written nowhere):')
      console.log(token)
      console.log('')
      console.log(`identityTokenSha256 ${s.tokenSha256}   (for the production authorization record)`)
      console.log(`project hash prefix ${s.projectRefSha256.slice(0, 12)}`)
      console.log('')
      console.log('SQL to run once on V2 Prod (psql as postgres, or the SQL Editor):')
      console.log(s.sql)
      console.log('')
      console.log('Read-back (expect exactly one row: production, the project hash above, the identityTokenSha256 above):')
      console.log(s.readBackSql)
    } catch (e) { console.error(`REFUSED: ${e.message}`); process.exitCode = 3 }
  }
}

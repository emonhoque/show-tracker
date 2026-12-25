// Recap reads its year list from public.started_show_years (MIG-086). The database fixtures that run the Recap route on an earlier
// chain do not have it yet, so it is created for the length of the run from the migration file itself (the real definition, not a
// copy) and dropped again, so the incremental files still apply cleanly to that database afterwards. A database that has it is left alone.
import { migrationText } from './migration-source.mjs'

const FILE = '20261226110000_recap_started_show_years.sql'
const SIGNATURE = 'public.started_show_years(timestamp with time zone)'

export async function withRecapYears(db, run) {
  const present = (await db.query('select to_regprocedure($1) is not null as present', [SIGNATURE])).rows[0].present
  if (!present) await db.exec(migrationText(FILE))
  try {
    return await run()
  } finally {
    if (!present) await db.exec(`drop function ${SIGNATURE}`)
  }
}

// A throwaway PostgreSQL server for the benchmark: made in a new temporary folder, reached through that folder or this computer only, and removed at the end.
// It cannot reach a hosted database: it takes no address, and every variable that could name one is kept from it.
import { spawnSync } from 'node:child_process'
import { chownSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const WINDOWS = process.platform === 'win32'
export const cleanEnv = (env = process.env) => Object.fromEntries(Object.entries(env).filter(([name]) => !/^(NEXT_PUBLIC_)?SUPABASE_|^DATABASE_URL$|^POSTGRES_|^PG(?!_BIN$)[A-Z_]*$|^VERCEL_|^BLOB_/i.test(name)))

/** PG_BIN, or what pg_config names, or the newest Debian installation. */
function binaries() {
  const debian = '/usr/lib/postgresql'
  const folders = [process.env.PG_BIN, spawnSync('pg_config', ['--bindir'], { encoding: 'utf8' }).stdout?.trim(),
    ...(existsSync(debian) ? readdirSync(debian).sort((a, b) => b - a).map((version) => path.join(debian, version, 'bin')) : [])]
  const found = folders.find((folder) => folder && ['initdb', 'pg_ctl', 'psql', 'pgbench'].every((name) => existsSync(path.join(folder, WINDOWS ? `${name}.exe` : name))))
  if (!found) throw new Error('PostgreSQL 16 or newer with initdb, pg_ctl, psql and pgbench is needed. Name its folder in PG_BIN.')
  return found
}

export function startCluster() {
  const bin = binaries()
  const folder = mkdtempSync(path.join(os.tmpdir(), 'feature-usage-'))
  // PostgreSQL refuses to run as root, so there it runs as its own user.
  const owner = !WINDOWS && process.getuid() === 0 ? { uid: Number(spawnSync('id', ['-u', 'postgres'], { encoding: 'utf8' }).stdout), gid: Number(spawnSync('id', ['-g', 'postgres'], { encoding: 'utf8' }).stdout) } : {}
  if (owner.uid) chownSync(folder, owner.uid, owner.gid)
  const port = String(50000 + (process.pid % 9000))
  const at = ['-h', WINDOWS ? '127.0.0.1' : folder, '-p', port, '-U', 'postgres']
  const run = (name, args, options = {}) => {
    const done = spawnSync(path.join(bin, name), args, { encoding: 'utf8', maxBuffer: 2 ** 30, cwd: folder, env: { ...cleanEnv(), ...options.env }, ...owner, ...options, ...(options.env && { env: { ...cleanEnv(), ...options.env } }) })
    if (done.status !== 0 && !options.mayFail) throw new Error(`${name}: ${(done.stderr || done.error?.message || '').slice(0, 1500)}`)
    return done
  }
  const data = path.join(folder, 'data')
  run('initdb', ['-D', data, '-A', 'trust', '-U', 'postgres', '--encoding=UTF8', '--locale=C'])
  const settings = { listen_addresses: WINDOWS ? "'127.0.0.1'" : "''", port, shared_buffers: "'128MB'", max_connections: 60, checkpoint_timeout: "'30min'", max_wal_size: "'4GB'", ...(!WINDOWS && { unix_socket_directories: `'${folder}'` }) }
  writeFileSync(path.join(data, 'postgresql.auto.conf'), Object.entries(settings).map(([name, value]) => `${name} = ${value}\n`).join(''), WINDOWS ? {} : { mode: 0o644 })
  const control = (...args) => run('pg_ctl', ['-D', data, '-l', path.join(folder, 'log'), '-w', ...args], { stdio: 'ignore' })
  control('start')
  const sql = (db, text, options = {}) => run('psql', [...at, '-d', db, '-XAtq', '-v', 'ON_ERROR_STOP=1'], { input: text, ...options }).stdout
  return {
    folder, sql,
    json: (db, text) => sql(db, text).split('\n').filter(Boolean).map((line) => JSON.parse(line)),
    /** How often the server had to end a transaction because two waited for each other. It counts retried ones too. */
    deadlocks: (db) => Number(sql(db, 'select pg_stat_force_next_flush() is null; select deadlocks from pg_stat_database where datname = current_database();').trim().split('\n').at(-1)),
    restart: () => control('restart', '-m', 'fast'),
    /** One pgbench run. Every transaction is timed by itself. */
    load(db, scripts, { clients = 1, each, seconds, durable = true, tries = 1 }) {
      const files = scripts.map((text, index) => { const file = path.join(folder, `script-${index}.sql`); writeFileSync(file, text); if (owner.uid) chownSync(file, owner.uid, owner.gid); return ['-f', file] }).flat()
      const done = run('pgbench', [...at, '-n', '-l', '--log-prefix=timed', '-c', String(clients), '-j', String(Math.min(clients, 2)), ...(seconds ? ['-T', String(seconds)] : ['-t', String(each)]), `--max-tries=${tries}`, '--failures-detailed', ...files, db], { env: { PGOPTIONS: `-c synchronous_commit=${durable ? 'on' : 'off'}` } })
      const logs = readdirSync(folder).filter((name) => name.startsWith('timed.')), lines = logs.flatMap((name) => readFileSync(path.join(folder, name), 'utf8').split('\n').filter(Boolean))
      for (const name of logs) rmSync(path.join(folder, name))
      const times = lines.map((line) => line.split(' ')[2]).filter((value) => !/^[a-z]/.test(value)).map((value) => Number(value) / 1000)
      const odd = lines.find((line) => !/^[a-z]/.test(line.split(' ')[2]) && !(Number(line.split(' ')[2]) > 0))
      if (odd) throw new Error(`pgbench reported a time that cannot be: ${odd}`)
      return { times, tps: Number(done.stdout.match(/tps = ([0-9.]+)/)[1]) }
    },
    stop() { run('pg_ctl', ['-D', data, '-m', 'immediate', 'stop'], { stdio: 'ignore', mayFail: true }); rmSync(folder, { recursive: true, force: true }) },
  }
}

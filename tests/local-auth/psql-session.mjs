// One `psql` that stays open in the stack's database container, behind a synchronous call. Starting `docker.exe` costs about 0.75 s
// on the Windows PC, and the sign-in suite runs a great many single statements. Each call reconnects first (`\connect`), so it gets
// a database session of its own, as a new `psql` did: no role, setting or open transaction survives from the call before. A failing
// statement ends `psql` (ON_ERROR_STOP); the next call starts a new one.
import { Worker, isMainThread, workerData, MessageChannel, receiveMessageOnPort } from 'node:worker_threads'
import { spawn } from 'node:child_process'

/** The script one call sends: a fresh session, the statements, a closing semicolon for a last one without, and the marker. */
export const sessionScript = (sql, quiet, marker) => `\\set QUIET on\n\\connect\n\\set QUIET ${quiet ? 'on' : 'off'}\n${sql}\n;\n\\echo ${marker}\n`

/**
 * @param {string[]} command the psql process to keep open, program first
 * @returns {(sql: string, flags?: string[]) => string} the trimmed output; throws `sql failed: ...`. The only flag is `-q`.
 */
export function psqlSession(command, { timeout = 120_000 } = {}) {
  const flag = new Int32Array(new SharedArrayBuffer(4))
  const { port1, port2 } = new MessageChannel()
  const worker = new Worker(new URL(import.meta.url), { workerData: { psqlSession: { command, flag, port: port2 } }, transferList: [port2] })
  worker.unref()
  port1.unref()
  let calls = 0
  return (sql, flags = []) => {
    if (flags.some((name) => name !== '-q')) throw new Error(`the open psql session does not take ${flags.join(' ')}`)
    Atomics.store(flag, 0, 0)
    port1.postMessage({ sql, quiet: flags.includes('-q'), marker: `__psql_done_${process.pid}_${++calls}__` })
    if (Atomics.wait(flag, 0, 0, timeout) === 'timed-out') throw new Error('sql failed: no answer from the open psql session')
    const { ok, text } = receiveMessageOnPort(port1).message
    if (!ok) throw new Error('sql failed: ' + text.slice(0, 300))
    return text.trim()
  }
}

if (!isMainThread && workerData?.psqlSession) {
  const { command: [program, ...args], flag, port } = workerData.psqlSession
  let child = null
  let current = null
  let out = ''
  let err = ''
  const answer = (ok, text) => {
    if (!current) return
    current = null
    port.postMessage({ ok, text })
    Atomics.store(flag, 0, 1)
    Atomics.notify(flag, 0)
  }
  const start = () => {
    const started = spawn(program, args)
    started.stdout.setEncoding('utf8').on('data', (chunk) => {
      out += chunk
      if (!current) return
      const end = out.indexOf(current.marker)
      if (end >= 0) answer(true, out.slice(0, end))
    })
    started.stderr.setEncoding('utf8').on('data', (chunk) => { err += chunk })
    started.stdin.on('error', () => {}) // a psql that has ended is reported by `close`
    started.on('error', (error) => { err += error.message })
    started.on('close', () => { if (child === started) { child = null; answer(false, err) } })
    return started
  }
  port.on('message', ({ sql, quiet, marker }) => {
    current = { marker }
    out = ''
    err = ''
    child ??= start()
    child.stdin.write(sessionScript(sql, quiet, marker))
  })
}

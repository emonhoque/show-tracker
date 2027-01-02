// A local stand-in for the Vercel Blob store (DR-341), for testing uploads with no hosted store, real token or network.
//
//   node scripts/blob-standin.mjs -- npm run dev -- -H 127.0.0.1 -p 3104
//
// The application is unchanged. The real @vercel/blob SDK talks to this server (VERCEL_BLOB_API_URL), stored URLs keep the
// trusted-store shape the database constraints require, and scripts/blob-standin-preload.mjs answers the server's reads of
// that host (next/image and /api/image-proxy) from the local folder. Images a browser loads directly (profile photos and a
// few previews) are not redirected: an automated check serves them with routeStandin() below.
//
// It proves local behaviour only, never the real storage integration. It refuses to run on Vercel or against a Supabase
// project that is not on this machine, so a stand-in URL cannot be written into a hosted database.
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { TRUSTED_BLOB_STORE_IDS, blobHostForStore } from '../lib/blob-store.ts'

const root = fileURLToPath(new URL('..', import.meta.url))
const STORE_ID = TRUSTED_BLOB_STORE_IDS[0]
export const STANDIN_HOST = blobHostForStore(STORE_ID)
/** Shaped like a read/write token for the trusted store so the application's own guard accepts it. It opens nothing. */
export const STANDIN_TOKEN = ['vercel', 'blob', 'rw', STORE_ID, 'localstandin'].join('_')
export const DEFAULT_PORT = 3190
const MAX_BYTES = 10 * 1024 * 1024
const DEFAULT_CACHE_SECONDS = 31536000
const PATHNAME = /^(?!.*(?:^|\/)\.{1,2}(?:\/|$))[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]'])

/** Throws unless the environment is this machine only. Names variables, never values. */
export function assertLocalOnly(env) {
  if (env.VERCEL || env.VERCEL_ENV) throw new Error('The upload stand-in does not run on Vercel.')
  for (const name of ['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_URL']) {
    if (!LOOPBACK.has(URL.parse(env[name] ?? '')?.hostname)) throw new Error(`The upload stand-in needs ${name} to be a local (loopback) address.`)
  }
}

/** Starts the stand-in on a loopback port. `port: 0` picks a free one. `ownToken` stands for the short-lived credentials of a deployment: they name the store beside them. */
export async function startStandin({ dir, port = DEFAULT_PORT, ownToken }) {
  const folder = resolve(dir)
  const files = (pathname) => ({ object: join(folder, 'objects', pathname), meta: join(folder, 'meta', `${pathname}.json`) })
  const urlFor = (pathname) => `https://${STANDIN_HOST}/${pathname}`

  /** The object pathname for a stored URL or a bare pathname; null for another host or an unsafe name. */
  function pathnameOf(value) {
    const url = URL.parse(value)
    if (url && url.hostname !== STANDIN_HOST) return null
    const pathname = url ? url.pathname.slice(1) : value
    return PATHNAME.test(pathname) ? pathname : null
  }

  const read = async (pathname) => {
    const { object, meta } = files(pathname)
    try {
      return { bytes: await readFile(object), meta: JSON.parse(await readFile(meta, 'utf8')) }
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null
      throw error
    }
  }

  /** Every object's pathname that begins with `prefix`, sorted. */
  async function pathnames(prefix) {
    const entries = await readdir(join(folder, 'objects'), { recursive: true, withFileTypes: true }).catch((error) => {
      if (error.code === 'ENOENT') return []
      throw error
    })
    return entries.filter((entry) => entry.isFile())
      .map((entry) => relative(join(folder, 'objects'), join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
      .filter((name) => name.startsWith(prefix)).sort()
  }

  async function body(request) {
    const chunks = []
    let length = 0
    for await (const chunk of request) {
      length += chunk.length
      if (length > MAX_BYTES) return null
      chunks.push(chunk)
    }
    return Buffer.concat(chunks)
  }

  const send = (response, status, value) => {
    response.writeHead(status, { 'content-type': 'application/json' })
    response.end(JSON.stringify(value))
  }
  const refuse = (response, status, code, message) => send(response, status, { error: { code, message } })

  async function handle(request, response) {
    const { pathname: route, searchParams } = new URL(request.url, 'http://stand-in')

    if (request.method === 'GET' && route.startsWith('/objects/')) {
      const name = pathnameOf(route.slice('/objects/'.length))
      const found = name && await read(name)
      if (!found) return refuse(response, 404, 'not_found', 'No such object')
      response.writeHead(200, { 'content-type': found.meta.contentType, 'content-length': found.bytes.length, 'cache-control': 'no-store' })
      return response.end(found.bytes)
    }

    const own = Boolean(ownToken) && request.headers.authorization === `Bearer ${ownToken}` && request.headers['x-vercel-blob-store-id'] === STORE_ID
    if (!own && request.headers.authorization !== `Bearer ${STANDIN_TOKEN}`) return refuse(response, 403, 'forbidden', 'Wrong token')

    if (request.method === 'PUT' && route === '/api/') {
      const name = pathnameOf(searchParams.get('pathname') ?? '')
      if (!name) return refuse(response, 400, 'bad_request', 'Unsafe pathname')
      const bytes = await body(request)
      if (!bytes) return refuse(response, 400, 'bad_request', 'Object too large')
      const { object, meta } = files(name)
      const contentType = request.headers['x-content-type'] || TYPES[name.split('.').pop()] || 'application/octet-stream'
      await mkdir(dirname(object), { recursive: true })
      await mkdir(dirname(meta), { recursive: true })
      try {
        await writeFile(object, bytes, { flag: request.headers['x-allow-overwrite'] === '1' ? 'w' : 'wx' })
      } catch (error) {
        if (error.code === 'EEXIST') return refuse(response, 400, 'bad_request', 'This blob already exists')
        throw error
      }
      const seconds = request.headers['x-cache-control-max-age'] ?? DEFAULT_CACHE_SECONDS
      const stored = { contentType, cacheControl: `public, max-age=${seconds}`, uploadedAt: new Date().toISOString(), etag: `"${createHash('sha256').update(bytes).digest('hex').slice(0, 32)}"` }
      await writeFile(meta, JSON.stringify(stored))
      return send(response, 200, describe(name, bytes, stored))
    }

    if (request.method === 'GET' && route === '/api' && !searchParams.has('url')) {
      const names = await pathnames(searchParams.get('prefix') ?? '')
      const from = Number(searchParams.get('cursor') ?? 0), to = from + Number(searchParams.get('limit') ?? 1000)
      const blobs = []
      for (const name of names.slice(from, to)) {
        const found = await read(name)
        if (found) blobs.push(describe(name, found.bytes, found.meta))
      }
      return send(response, 200, { blobs, hasMore: to < names.length, ...(to < names.length && { cursor: String(to) }) })
    }

    if (request.method === 'GET' && route === '/api') {
      const name = pathnameOf(searchParams.get('url') ?? '')
      const found = name && await read(name)
      return found ? send(response, 200, describe(name, found.bytes, found.meta)) : refuse(response, 404, 'not_found', 'No such object')
    }

    if (request.method === 'POST' && route === '/api/delete') {
      const bytes = await body(request)
      const urls = bytes ? JSON.parse(bytes.toString('utf8')).urls : null
      if (!Array.isArray(urls)) return refuse(response, 400, 'bad_request', 'No urls')
      for (const name of urls.map(pathnameOf).filter(Boolean)) {
        const { object, meta } = files(name)
        await rm(object, { force: true })
        await rm(meta, { force: true })
      }
      return send(response, 200, {})
    }

    return refuse(response, 404, 'not_found', 'Unknown request')
  }

  function describe(pathname, bytes, meta) {
    const url = urlFor(pathname)
    return { url, downloadUrl: `${url}?download=1`, pathname, size: bytes.length, contentType: meta.contentType,
      contentDisposition: 'inline', cacheControl: meta.cacheControl ?? `public, max-age=${DEFAULT_CACHE_SECONDS}`, uploadedAt: meta.uploadedAt, etag: meta.etag }
  }

  const server = createServer((request, response) => {
    handle(request, response).catch((error) => {
      console.error('Upload stand-in failed:', error.message)
      if (!response.headersSent) refuse(response, 500, 'internal_server_error', 'Stand-in failed')
      else response.end()
    })
  })
  await new Promise((done, fail) => {
    server.once('error', fail)
    server.listen(port, '127.0.0.1', done)
  })
  const origin = `http://127.0.0.1:${server.address().port}`
  return { origin, dir: folder, close: () => new Promise((done) => server.close(done)) }
}

const TYPES = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }

/** What a command needs in its environment to use a running stand-in. */
export function standinEnvironment(origin, env = {}) {
  const preload = pathToFileURL(join(root, 'scripts/blob-standin-preload.mjs')).href
  return {
    ...env,
    BLOB_READ_WRITE_TOKEN: STANDIN_TOKEN,
    VERCEL_BLOB_API_URL: `${origin}/api`,
    VERCEL_BLOB_RETRIES: '0',
    BLOB_STANDIN_ORIGIN: origin,
    NODE_OPTIONS: [env.NODE_OPTIONS, `--import=${preload}`].filter(Boolean).join(' '),
  }
}

/** For Playwright: serves the images a browser would otherwise request from the real store host. */
export async function routeStandin(context, origin) {
  await context.route(`https://${STANDIN_HOST}/**`, async (route) => {
    const response = await fetch(`${origin}/objects${new URL(route.request().url()).pathname}`)
    await route.fulfill({
      status: response.status,
      contentType: response.headers.get('content-type') ?? 'application/octet-stream',
      body: Buffer.from(await response.arrayBuffer()),
    })
  })
}

/** The Supabase addresses `next dev` would use: the shell, then the project's env files. Values are never printed. */
function projectEnvironment() {
  const { loadEnvConfig } = createRequire(import.meta.url)('@next/env')
  const before = { ...process.env }
  loadEnvConfig(root, true, { info() {}, error() {} })
  const combined = { ...process.env }
  for (const name of Object.keys(combined)) if (!(name in before)) delete process.env[name]
  return combined
}

async function main(args) {
  const separator = args.indexOf('--')
  const options = args.slice(0, separator < 0 ? args.length : separator)
  const command = separator < 0 ? [] : args.slice(separator + 1)
  const value = (name, fallback) => (options.includes(name) ? options[options.indexOf(name) + 1] : fallback)
  const port = Number(value('--port', DEFAULT_PORT))
  const dir = value('--dir', join(root, '.local/blob-standin'))

  assertLocalOnly(projectEnvironment())
  const standin = await startStandin({ dir, port })
  console.log(`Upload stand-in (local only) at ${standin.origin}, files in ${standin.dir}`)
  if (!command.length) return

  const child = spawn(command[0], command.slice(1), { stdio: 'inherit', env: standinEnvironment(standin.origin, process.env) })
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal))
  child.on('exit', (code) => standin.close().then(() => process.exit(code ?? 1)))
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message)
    process.exit(1)
  })
}

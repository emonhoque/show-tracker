// A stand-in for a private Vercel Blob store on this machine: the real library talks to it (VERCEL_BLOB_API_URL). It keeps files in memory, knows one token, and
// can be switched off, to see what happens when the store does not answer. It proves what the application does, not what Vercel does.
import { createServer } from 'node:http'

export const RECORD_STORE_ID = 'recordstandin'
export const RECORD_STORE_TOKEN = ['vercel', 'blob', 'rw', RECORD_STORE_ID, 'localonly'].join('_')

export async function startRecordStore({ port = 0 } = {}) {
  const files = new Map(), store = { files, down: false, calls: [] }
  const url = (name) => `https://${RECORD_STORE_ID}.private.blob.vercel-storage.com/${name}`
  const about = (name) => ({ url: url(name), downloadUrl: url(name), pathname: name, size: Buffer.byteLength(files.get(name)), contentType: 'application/json', contentDisposition: 'inline', uploadedAt: '2027-01-01T00:00:00.000Z', etag: '"x"' })
  const server = createServer(async (request, response) => {
    const send = (status, value) => { response.writeHead(status, { 'content-type': 'application/json' }); response.end(typeof value === 'string' ? value : JSON.stringify(value)) }
    const refuse = (status, code) => send(status, { error: { code, message: code } })
    const { pathname, searchParams } = new URL(request.url, 'http://store'), chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const body = Buffer.concat(chunks).toString('utf8')
    store.calls.push(`${request.method} ${pathname}`)
    if (store.down) return refuse(503, 'service_unavailable')
    if (request.headers.authorization !== `Bearer ${RECORD_STORE_TOKEN}`) return refuse(403, 'forbidden')
    // The address of a file, as a fetch of the recovery tool asks for it.
    if (request.method === 'GET' && pathname.startsWith('/files/')) { const name = pathname.slice(7); return files.has(name) ? send(200, files.get(name)) : refuse(404, 'not_found') }
    if (request.method === 'PUT') {
      if (request.headers['x-vercel-blob-access'] !== 'private') return refuse(400, 'bad_request')
      const name = searchParams.get('pathname')
      if (files.has(name) && request.headers['x-allow-overwrite'] !== '1') return refuse(400, 'bad_request')
      files.set(name, body); return send(200, about(name))
    }
    if (request.method === 'POST' && pathname.endsWith('/delete')) { for (const one of JSON.parse(body).urls) files.delete(one.replace(/^https:\/\/[^/]+\//, '')); return send(200, {}) }
    if (request.method === 'GET') {
      const names = [...files.keys()].sort(), from = Number(searchParams.get('cursor') ?? 0), limit = Number(searchParams.get('limit') ?? 1000), page = names.slice(from, from + limit)
      return send(200, { blobs: page.map(about), hasMore: from + limit < names.length, cursor: String(from + limit) })
    }
    return refuse(404, 'not_found')
  })
  await new Promise((done, fail) => { server.once('error', fail); server.listen(port, '127.0.0.1', done) })
  store.origin = `http://127.0.0.1:${server.address().port}`
  store.env = { ACCOUNT_RECORDS_BLOB_TOKEN: RECORD_STORE_TOKEN, VERCEL_BLOB_API_URL: `${store.origin}/api`, VERCEL_BLOB_RETRIES: '0' }
  store.close = () => new Promise((done) => server.close(done))
  return store
}

import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const {
  TRUSTED_BLOB_STORE_IDS,
  assertBlobConfigConsistent,
  isTrustedBlobHost,
  resolveBlobWriteTarget,
  storeIdFromToken,
  trustedBlobHosts,
} = await import('../../lib/blob-store.ts')
const { allowedUploadTypes, imageExtensionFor } = await import('../../lib/image-upload.ts')
const { matchesImageSignature } = await import('../../lib/image-file.ts')

const trusted = TRUSTED_BLOB_STORE_IDS[0]
const trustedToken = `vercel_blob_rw_${trusted.toUpperCase()}_abcDEF123456`
const otherToken = 'vercel_blob_rw_SOMEONEELSESTORE_abcDEF123456'

test('the existing shared store and its token are accepted (owner decision, DEC-076)', () => {
  assert.deepEqual(resolveBlobWriteTarget(trustedToken), { ok: true, storeId: trusted, host: `${trusted}.public.blob.vercel-storage.com` })
  assert.equal(storeIdFromToken(trustedToken), trusted)
})

test('a write is refused unless the token belongs to the trusted store (fail closed)', () => {
  const problem = (token) => resolveBlobWriteTarget(token).problem
  assert.equal(problem(undefined), 'token-missing')
  assert.equal(problem(''), 'token-missing')
  assert.equal(problem('not-a-token'), 'token-malformed')
  assert.equal(problem('vercel_blob_rw__secret'), 'token-malformed')
  assert.equal(problem(otherToken), 'token-store-untrusted')
})

test('reads are the exact trusted host, never another Blob store', () => {
  assert.deepEqual(trustedBlobHosts(), [`${trusted}.public.blob.vercel-storage.com`])
  assert.equal(isTrustedBlobHost(`${trusted}.public.blob.vercel-storage.com`), true)
  assert.equal(isTrustedBlobHost(`${trusted.toUpperCase()}.public.blob.vercel-storage.com`), true)
  assert.equal(isTrustedBlobHost('someoneelsestore.public.blob.vercel-storage.com'), false)
  assert.equal(isTrustedBlobHost(`${trusted}.public.blob.vercel-storage.com.evil.test`), false)
  assert.equal(isTrustedBlobHost(`x${trusted}.public.blob.vercel-storage.com`), false)
  assert.equal(isTrustedBlobHost('public.blob.vercel-storage.com'), false)
})

test('startup throws only for a token of another store', () => {
  assert.doesNotThrow(() => assertBlobConfigConsistent(undefined))
  assert.doesNotThrow(() => assertBlobConfigConsistent(trustedToken))
  assert.throws(() => assertBlobConfigConsistent(otherToken), /does not trust/)
  assert.throws(() => assertBlobConfigConsistent('nonsense'), /not a Vercel Blob/)
})

test('guard messages never contain the token or the store id', () => {
  for (const token of [otherToken, 'vercel_blob_rw_x', undefined]) {
    const result = resolveBlobWriteTarget(token)
    assert.equal(result.ok, false)
    if (token) assert.equal(JSON.stringify(result).includes(token), false)
  }
  assert.throws(() => assertBlobConfigConsistent(otherToken), (error) => !error.message.includes('SOMEONEELSE') && !error.message.includes(trusted))
})

test('uploads take the extension from the validated type and check the leading bytes', () => {
  assert.deepEqual(allowedUploadTypes, ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'])
  assert.equal(imageExtensionFor('image/jpg'), 'jpg')
  assert.equal(imageExtensionFor('image/svg+xml'), null)
  assert.equal(imageExtensionFor('__proto__'), null)
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0])
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])
  const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0, 0, 0, 0]), Buffer.from('WEBP')])
  assert.equal(matchesImageSignature(png, 'image/png'), true)
  assert.equal(matchesImageSignature(jpeg, 'image/jpeg'), true)
  assert.equal(matchesImageSignature(webp, 'image/webp'), true)
  assert.equal(matchesImageSignature(png, 'image/jpeg'), false)
  assert.equal(matchesImageSignature(Buffer.from('<svg xmlns=...'), 'image/png'), false)
  assert.equal(matchesImageSignature(png, 'image/gif'), false)
})

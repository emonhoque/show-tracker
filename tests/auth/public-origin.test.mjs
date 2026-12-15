// Redirect origin for the email-link routes behind the development proxy (B-132). Production behaviour must not change.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { publicOrigin } = await import('../../lib/auth/public-origin.ts')
const request = (headers = {}, origin = 'https://localhost:3100') => ({ nextUrl: { origin }, headers: new Headers(headers) })
const dev = { NODE_ENV: 'development', NEXT_DEV_ALLOWED_ORIGINS: 'dev.example.test, other.example.test' }
const forwarded = { 'x-forwarded-host': 'dev.example.test', 'x-forwarded-proto': 'https' }

test('a listed development host is used when forwarded', () => {
  assert.equal(publicOrigin(request(forwarded), dev), 'https://dev.example.test')
  assert.equal(publicOrigin(request({ ...forwarded, 'x-forwarded-host': 'Other.Example.Test, x' }), dev), 'https://other.example.test')
})

test('production never trusts forwarded headers', () => {
  assert.equal(publicOrigin(request(forwarded), { ...dev, NODE_ENV: 'production' }), 'https://localhost:3100')
})

test('an unlisted or missing host, or an empty allow-list, leaves the origin unchanged', () => {
  assert.equal(publicOrigin(request({ ...forwarded, 'x-forwarded-host': 'evil.example.test' }), dev), 'https://localhost:3100')
  assert.equal(publicOrigin(request(), dev), 'https://localhost:3100')
  assert.equal(publicOrigin(request(forwarded), { NODE_ENV: 'development' }), 'https://localhost:3100')
})

import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { openPackage, openPastedPackage } = await import('../../lib/show-import/client.ts')
const { EXAMPLE_MANIFEST, IMPORT_LIMITS } = await import('../../lib/show-import/contract.ts')

const single = { ...EXAMPLE_MANIFEST, shows: [EXAMPLE_MANIFEST.shows[0]] }
const multiple = {
  ...single,
  shows: [...single.shows, { ...single.shows[0], import_id: 'second-show', date: '2027-04-02' }],
}
const upload = (text) => openPackage(new File([text], 'shows.json', { type: 'application/json' }))

test('raw and fenced clipboard JSON open the same single- and multi-show manifests as files', async () => {
  for (const manifest of [single, multiple]) {
    const json = JSON.stringify(manifest, null, 2)
    const uploaded = await upload(json)
    assert.equal(uploaded.ok, true)
    for (const text of [` \n${json}\t `, `\n\`\`\`json\r\n${json}\r\n\`\`\`\n`, `~~~\n${json}\n~~~`]) {
      const pasted = openPastedPackage(text)
      assert.deepEqual(pasted, { ok: true, pkg: { ...uploaded.pkg, name: 'Pasted JSON' } })
      assert.equal(pasted.pkg.posters.size, 0)
      assert.equal(pasted.pkg.manifest.shows[0].poster, manifest.shows[0].poster)
    }
  }
})

test('pasted and uploaded JSON report the same syntax, schema and reference errors', async () => {
  const badSchema = { ...single, shows: [{ ...single.shows[0], unsupported_poster_url: 'https://example.invalid/poster.jpg' }] }
  const badReference = { ...single, shows: [{ ...single.shows[0], venue: 'unknown-venue' }] }
  for (const text of ['{"shows": [}', JSON.stringify(badSchema), JSON.stringify(badReference)]) {
    const uploaded = await upload(text)
    assert.equal(uploaded.ok, false)
    assert.deepEqual(openPastedPackage(text), uploaded)
    assert.deepEqual(openPastedPackage(`\`\`\`json\n${text}\n\`\`\``), uploaded)
  }
})

test('paste rejects empty input, unrelated prose, and multiple code blocks', () => {
  const json = JSON.stringify(single)
  const block = `\`\`\`json\n${json}\n\`\`\``
  for (const text of ['', ' \t\r\n', '\`\`\`json\n\`\`\`']) {
    assert.match(openPastedPackage(text).issues[0].message, /Paste the contents of a shows.json manifest/)
  }
  for (const text of [`Here is your manifest.\n${block}`, `${block}\n${block}`, `${block}\nExtra text.`, `${json}\nExtra text.`]) {
    assert.match(openPastedPackage(text).issues[0].message, /not valid JSON/)
  }
})

test('an assistant\'s whole answer is still refused, and the message says to copy the JSON block alone', () => {
  const json = JSON.stringify(single, null, 2)
  const block = `\`\`\`json\n${json}\n\`\`\``
  const only = /Copy only the complete JSON block of the answer, from its first \{ to its last \}/
  // With the words before it, after it or on both sides, with the marks of the block or copied without them, two blocks, and a block that was cut off.
  for (const text of [`Here is the package.\n\n${block}`, `${block}\n\nShows: one. Uncertain: nothing.`, `Done.\n${json}\nLeft out: none.`, `${json}\n\nShows: one.`, `${block}\n${block}`, block.slice(0, 200)]) {
    const read = openPastedPackage(text)
    assert.equal(read.ok, false)
    assert.equal(read.issues.length, 1)
    assert.match(read.issues[0].message, only)
  }
  assert.equal(openPastedPackage(block).ok, true, 'the block with its marks')
  assert.equal(openPastedPackage(json).ok, true, 'the block without them')
  // A fault inside the block keeps its own message, and so does text without a package.
  for (const text of ['{"shows": [}', 'Nothing here.']) assert.doesNotMatch(openPastedPackage(text).issues[0].message, only)
})

test('paste enforces the file limit in UTF-8 bytes for raw and fenced input', async () => {
  const json = JSON.stringify(single)
  for (const text of [`${json}${' '.repeat(IMPORT_LIMITS.manifestBytes)}`, `\`\`\`json\n${'é'.repeat(IMPORT_LIMITS.manifestBytes / 2)}\n\`\`\``]) {
    const uploaded = await upload(text)
    assert.match(uploaded.issues[0].message, /larger than 1 MB/)
    assert.deepEqual(openPastedPackage(text), uploaded)
  }
})

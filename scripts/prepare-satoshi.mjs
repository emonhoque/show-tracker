import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'

const destination = new URL('../public/assets/fonts/satoshi-variable.woff2', import.meta.url)
const directory = new URL('.', destination)
// Direct WOFF2 URL from Fontshare's Satoshi variable-font CSS.
const fontUrl = 'https://cdn.fontshare.com/wf/NWBQYJIM7GCZ5XWD7D26ARB3VDY55ZRT/K63EV2KZIGKLE7RANQ2U42S6SVHU5RJ7/X6XYTKIVDUW7GZTZPZNN4EUM5KH54KHF.woff2'
// SHA-256 of the unmodified variable WOFF2 from Fontshare's official Satoshi distribution.
const expectedHash = 'e739aff9b4d02c264341d6d4872edcda28e79373aeda936f659566a1cd3eb47f'

function verifyFont(bytes) {
  if (createHash('sha256').update(bytes).digest('hex') !== expectedHash) {
    throw new Error('Satoshi font checksum mismatch.')
  }
}

async function downloadFont() {
  try {
    const response = await fetch(fontUrl, { signal: AbortSignal.timeout(15000) })
    if (!response.ok) throw new Error(`Fontshare returned HTTP ${response.status}`)
    return Buffer.from(await response.arrayBuffer())
  } catch (cause) {
    throw new Error('Could not download the pinned Satoshi WOFF2. Retry with Fontshare access or supply the checksum-verified official file at public/assets/fonts/satoshi-variable.woff2.', { cause })
  }
}

async function prepareFont() {
  const cached = await readFile(destination).catch((error) => {
    if (error.code !== 'ENOENT') throw error
    return null
  })
  if (cached) {
    verifyFont(cached)
    return
  }

  const font = await downloadFont()
  verifyFont(font)

  await mkdir(directory, { recursive: true })
  const temporaryFile = new URL(`satoshi-${randomUUID()}.tmp`, directory)
  try {
    await writeFile(temporaryFile, font)
    await rename(temporaryFile, destination)
  } finally {
    await rm(temporaryFile, { force: true })
  }
}

await prepareFont()

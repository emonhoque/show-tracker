// Edit artist opens on its title, not on the Name field: on a phone a focused field raises the keyboard and scrolls the sheet before
// the member has chosen what to change. Both entry points (the artist page and Artist management) use this one dialog.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { createElement } from 'react'
import { installDom } from '../helpers/ui/jsdom-env.mjs'
import { transpileTsx, stubResolution } from '../helpers/app/tsx-loader.mjs'
import { dynamicStub } from '../helpers/ui/dynamic-stub.mjs'
import '../helpers/app/load-app-typescript.mjs'

const root = new URL('../../', import.meta.url)
const source = (path) => readFileSync(new URL(path, root), 'utf8')
const react = JSON.stringify(import.meta.resolve('react'))
const stubs = {
  'server-only': '',
  'next/dynamic': dynamicStub(react),
  'next/navigation': 'export const useRouter = () => ({ push() {}, replace() {}, refresh() {} }); export const usePathname = () => "/artists"',
  'next/image': `import { createElement } from ${react}; export default function Image({ src, alt }) { return createElement('img', { src, alt }) }`,
  '@/components/artists/StreamingProfiles': 'export const StreamingProfiles = () => null; export const StreamingServicePanel = () => null',
}
registerHooks({
  resolve(specifier, context, next) {
    const stubbed = stubResolution(stubs, specifier)
    if (stubbed) return stubbed
    if (specifier.endsWith('.css')) return { shortCircuit: true, url: 'data:text/javascript,' }
    if (specifier.startsWith('@/')) {
      const base = fileURLToPath(new URL(specifier.slice(2), root))
      if (existsSync(base + '.tsx')) return { shortCircuit: true, url: new URL(specifier.slice(2) + '.tsx', root).href }
      if (existsSync(base + '.ts')) return { shortCircuit: true, url: new URL(specifier.slice(2) + '.ts', root).href }
    }
    return next(specifier, context)
  },
  load(url, context, next) {
    if (!url.endsWith('.tsx') || !url.startsWith(root.href)) return next(url, context)
    return transpileTsx(url)
  },
})

const ARTIST = { id: '40000000-0000-4000-8000-0000000000a1', artist_name: 'Synthetic Artist', disambiguation: null, image_url: null, spotify_id: null }

test('Edit artist opens with focus on its title and no text field focused', async () => {
  const { window, restore } = installDom()
  for (const key of ['CustomEvent', 'FocusEvent', 'HTMLInputElement', 'HTMLButtonElement', 'navigator']) Object.defineProperty(globalThis, key, { value: window[key], configurable: true })
  Object.assign(globalThis, { requestAnimationFrame: (run) => setTimeout(run, 0), cancelAnimationFrame: clearTimeout })
  const { ArtistEditDialog } = await import('../../components/EntityDialogs.tsx')
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  try {
    const opener = window.document.createElement('button')
    window.document.body.append(opener)
    opener.focus()
    const app = createRoot(window.document.getElementById('root'))
    await act(async () => { app.render(createElement(ArtistEditDialog, { open: true, onOpenChange() {}, value: ARTIST, onSaved() {} })) })
    await act(async () => { await new Promise((done) => setTimeout(done, 10)) })
    const active = window.document.activeElement
    assert.equal(active?.getAttribute('data-slot'), 'dialog-title')
    assert.equal(active?.textContent, 'Edit artist')
    assert.notEqual(active?.tagName, 'INPUT')
    // The fields stay reachable: Tab from the title goes on to Name.
    const name = window.document.querySelector('[role="dialog"] input')
    assert.ok(name, 'the Name field is still in the dialog')
    await act(async () => app.unmount())
  } finally {
    restore()
  }
})

test('the dialog keeps the shared title pattern and every entry point uses it', () => {
  const dialogs = source('components/EntityDialogs.tsx')
  assert.match(dialogs, /busy=\{saving \|\| linking\}[\s\S]{0,200}onOpenAutoFocus=\{focusDialogTitle\}/)
  assert.match(dialogs, /<DialogTitle tabIndex=\{-1\}>Edit artist<\/DialogTitle>/)
  for (const path of ['components/ArtistDetail.tsx', 'components/artists/ArtistManagement.tsx']) {
    assert.match(source(path), /<ArtistEditDialog /, `${path} opens the shared Edit artist dialog`)
  }
})

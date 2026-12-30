'use client'

import { useId, useState, useTransition, type ReactElement } from 'react'
import { Download } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { KeptThings } from '@/components/settings/KeptThings'
import { downloadFile } from '@/lib/download'
import type { PersonalFormat } from '@/lib/personal-export/file'
import { photoFiles, savePhotoFile, type ExportPhoto, type ExportPhotos } from '@/lib/personal-export/photos'
import { PAGE_MEMBER_HEADER } from '@/lib/page-member'
import { signOutThisDevice } from '@/lib/sign-out-client'

type Choice = PersonalFormat | 'photos'
const FORMATS: ReadonlyArray<{ value: Choice; label: string; about: string }> = [
  { value: 'page', label: 'Page', about: 'One page to read or print, in any browser.' },
  { value: 'spreadsheets', label: 'Spreadsheets', about: 'A ZIP file with a CSV file for each list, for Excel, Numbers or Google Sheets.' },
  { value: 'json', label: 'JSON', about: 'Everything in one file for other programs.' },
]
/** Only where the Journal, which offers its pictures itself, is closed. */
const PHOTOS = { value: 'photos', label: 'Photos', about: 'A ZIP file with the photos on your Journal cards.' } as const
const NONE: { files: ExportPhoto[][]; number: number } = { files: [], number: 1 }
const READY = 'Your file is ready. Look in your downloads.'
const FAILED = 'Your data could not be downloaded. Check your connection and try again.'

type Outcome = { ok: true; photos?: ExportPhotos } | { ok: false; error: string; signInAgain: boolean }

async function download(format: Choice, member?: string): Promise<Outcome> {
  try {
    const response = await fetch('/api/profile/export', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(member ? { [PAGE_MEMBER_HEADER]: member } : {}) }, body: JSON.stringify({ format }), cache: 'no-store' })
    if (!response.ok) {
      const answer = await response.json().catch(() => null) as { error?: string; signInAgain?: boolean } | null
      return { ok: false, error: answer?.error ?? FAILED, signInAgain: answer?.signInAgain === true }
    }
    if (format === 'photos') return { ok: true, photos: await response.json() as ExportPhotos }
    const name = /filename="([^"]+)"/.exec(response.headers.get('Content-Disposition') ?? '')?.[1] ?? 'show-tracker-my-data'
    downloadFile(await response.blob(), name)
    return { ok: true }
  } catch {
    return { ok: false, error: FAILED, signInAgain: false }
  }
}

/** A member's copy of their own data (FT-0250), in Settings. */
export function ExportMyData() {
  return (
    <div className="settings-item settings-signout" role="group" aria-labelledby="settings-export-heading">
      <span className="settings-item-icon" aria-hidden="true"><Download /></span>
      <div className="settings-item-text">
        <h3 id="settings-export-heading" className="settings-item-title">Your data</h3>
        <p className="settings-item-body">Download a copy of your shows, spending, merch, collections and settings.</p>
      </div>
      <ExportDialog trigger={<Button type="button" variant="outline">Download</Button>} />
    </div>
  )
}

/**
 * The download itself. The server decides who, how often, and whether to sign in again first. `leaving`: the member, on the page of an account
 * scheduled to be deleted, where nothing else of the application answers, and whether they have photos on Journal cards.
 */
export function ExportDialog({ trigger, leaving }: { trigger: ReactElement; leaving?: { member: string; photos: boolean } }) {
  const [open, setOpen] = useState(false)
  const [format, setFormat] = useState<Choice>('page')
  const [error, setError] = useState('')
  const [signInAgain, setSignInAgain] = useState(false)
  const [done, setDone] = useState('')
  const [left, setLeft] = useState(NONE)
  const [working, start] = useTransition()
  const about = useId(), formats = leaving?.photos ? [...FORMATS, PHOTOS] : FORMATS

  const change = (next: boolean) => {
    if (working) return
    setOpen(next)
    if (next) { setError(''); setSignInAgain(false); setDone(''); setLeft(NONE) }
  }
  const run = () => {
    setError('')
    setDone('')
    start(async () => {
      let { files, number } = left, missing = 0
      if (!files.length) {
        const outcome = await download(format, leaving?.member)
        if (!outcome.ok) { setError(outcome.error); setSignInAgain(outcome.signInAgain); return }
        if (!outcome.photos) { setDone(READY); return }
        files = photoFiles(outcome.photos.photos)
        number = 1
        missing = outcome.photos.missing
        if (!files.length) { setError('Your photos could not be found. Try again later.'); return }
      }
      // Several files are saved one at a time, each with a press of its own: browsers stop a page that saves more by itself.
      try { await savePhotoFile(files[0], `show-tracker-journal-photos${files.length > 1 || number > 1 ? `-${number}` : ''}.zip`) }
      catch { setLeft(NONE); setError(FAILED); return }
      setLeft({ files: files.slice(1), number: number + 1 })
      setDone([files.length > 1 ? `This file is ready. ${files.length - 1} more to download.` : READY, missing && `${missing} ${missing === 1 ? 'photo is' : 'photos are'} missing.`].filter(Boolean).join(' '))
    })
  }
  const leave = () => start(async () => { const failure = await signOutThisDevice(); if (failure) setError(failure) })

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent size="form" busy={working}>
        <DialogHeader>
          <DialogTitle>Download your data</DialogTitle>
          <DialogDescription>Only what is yours is in the file. Keep it somewhere safe: it includes your spending and notes.</DialogDescription>
        </DialogHeader>
        <DialogBody>
          {!signInAgain && (
            <div className="grid gap-2">
              <SegmentedControl label="Format" options={formats} value={format} onValueChange={(next) => { setFormat(next); setDone(''); setLeft(NONE) }} className="flex w-full [&>label]:px-2 max-[359px]:[&>label]:px-1" />
              <p id={about} className="text-sm text-muted-foreground">{formats.find(({ value }) => value === format)!.about}</p>
            </div>
          )}
          {error && <p role="alert" className="text-sm text-danger">{error}</p>}
          {!signInAgain && !leaving && <KeptThings />}
          <p role="status" className={done ? 'text-sm' : 'sr-only'}>{done}</p>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={working} onClick={() => change(false)}>{done ? 'Done' : 'Cancel'}</Button>
          {signInAgain
            ? <Button type="button" loading={working} onClick={leave}>{working ? 'Signing out…' : 'Sign out and sign in again'}</Button>
            : <Button type="button" loading={working} aria-describedby={about} onClick={run}>{working ? 'Preparing…' : left.files.length ? 'Download the next file' : done ? 'Download again' : 'Download'}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

'use client'

import { useId, useState, useTransition, type ReactElement } from 'react'
import { Download } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { KeptThings } from '@/components/settings/KeptThings'
import { downloadFile } from '@/lib/download'
import type { PersonalFormat } from '@/lib/personal-export/file'
import { PAGE_MEMBER_HEADER } from '@/lib/page-member'
import { signOutThisDevice } from '@/lib/sign-out-client'

const FORMATS: ReadonlyArray<{ value: PersonalFormat; label: string; about: string }> = [
  { value: 'page', label: 'Page', about: 'One page to read or print, in any browser.' },
  { value: 'spreadsheets', label: 'Spreadsheets', about: 'A ZIP file with a CSV file for each list, for Excel, Numbers or Google Sheets.' },
  { value: 'json', label: 'JSON', about: 'Everything in one file for other programs.' },
]
const FAILED = 'Your data could not be downloaded. Check your connection and try again.'

type Outcome = { ok: true } | { ok: false; error: string; signInAgain: boolean }

async function download(format: PersonalFormat, member?: string): Promise<Outcome> {
  try {
    const response = await fetch('/api/profile/export', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(member ? { [PAGE_MEMBER_HEADER]: member } : {}) }, body: JSON.stringify({ format }), cache: 'no-store' })
    if (!response.ok) {
      const answer = await response.json().catch(() => null) as { error?: string; signInAgain?: boolean } | null
      return { ok: false, error: answer?.error ?? FAILED, signInAgain: answer?.signInAgain === true }
    }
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
 * scheduled to be deleted, where nothing else of the application answers.
 */
export function ExportDialog({ trigger, leaving }: { trigger: ReactElement; leaving?: string }) {
  const [open, setOpen] = useState(false)
  const [format, setFormat] = useState<PersonalFormat>('page')
  const [error, setError] = useState('')
  const [signInAgain, setSignInAgain] = useState(false)
  const [done, setDone] = useState(false)
  const [working, start] = useTransition()
  const about = useId()

  const change = (next: boolean) => {
    if (working) return
    setOpen(next)
    if (next) { setError(''); setSignInAgain(false); setDone(false) }
  }
  const run = () => {
    setError('')
    setDone(false)
    start(async () => {
      const outcome = await download(format, leaving)
      if (outcome.ok) { setDone(true); return }
      setError(outcome.error)
      setSignInAgain(outcome.signInAgain)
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
              <SegmentedControl label="Format" options={FORMATS} value={format} onValueChange={(next) => { setFormat(next); setDone(false) }} className="flex w-full [&>label]:px-2" />
              <p id={about} className="text-sm text-muted-foreground">{FORMATS.find(({ value }) => value === format)!.about}</p>
            </div>
          )}
          {error && <p role="alert" className="text-sm text-danger">{error}</p>}
          {!signInAgain && !leaving && <KeptThings />}
          <p role="status" className={done ? 'text-sm' : 'sr-only'}>{done ? 'Your file is ready. Look in your downloads.' : ''}</p>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={working} onClick={() => change(false)}>{done ? 'Done' : 'Cancel'}</Button>
          {signInAgain
            ? <Button type="button" loading={working} onClick={leave}>{working ? 'Signing out…' : 'Sign out and sign in again'}</Button>
            : <Button type="button" loading={working} aria-describedby={about} onClick={run}>{working ? 'Preparing…' : done ? 'Download again' : 'Download'}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

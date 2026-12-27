'use client'

import { useState } from 'react'
import { ClipboardCopy, Download } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { downloadFile } from '@/lib/download'
import { failureText } from '@/lib/failure-text'
import { useCopy } from '@/lib/hooks/use-copy'
import { showDay } from '@/lib/show-calendar'
import { KIT_INSTRUCTION, preparationKit } from '@/lib/show-import/client'
import type { ContractIssue } from '@/lib/show-import/contract'

/** What an AI assistant needs to write a package: one kit to attach and one sentence to send with it. */
export function PreparePackage() {
  const copy = useCopy()
  const [building, setBuilding] = useState(false)
  const [error, setError] = useState('')
  const download = async () => {
    setBuilding(true)
    setError('')
    try { downloadFile(new Blob([(await preparationKit()) as BlobPart], { type: 'application/zip' }), `show-tracker-ai-kit-${showDay(new Date())}.zip`) }
    catch (caught) { setError(failureText(caught, 'The kit could not be made. Try again.')) }
    finally { setBuilding(false) }
  }
  return (
    <section className="import-prepare" aria-labelledby="import-prepare-title">
      <h2 id="import-prepare-title" className="transfer-title">Prepare a package with AI</h2>
      <p className="transfer-muted">Attach the kit and your posters or event links, and send this:</p>
      <blockquote className="import-instruction">{KIT_INSTRUCTION}</blockquote>
      <div className="transfer-actions">
        <Button variant="outline" loading={building} onClick={() => void download()}><Download aria-hidden="true" />Download kit</Button>
        <Button variant="outline" onClick={() => void copy(KIT_INSTRUCTION, 'Instruction')}><ClipboardCopy aria-hidden="true" />Copy instruction</Button>
      </div>
      {error ? <p role="alert" className="import-invalid">{error}</p> : <p className="transfer-muted">The kit has the instructions, today’s venues, the format and an example. Import what the assistant returns, not the kit.</p>}
    </section>
  )
}

export function PackageIssues({ id, title, issues }: { id?: string; title: string; issues: readonly ContractIssue[] }) {
  return (
    <div id={id} role="alert" className="import-invalid">
      <p className="transfer-strong">{title}</p>
      <ul>{issues.slice(0, 50).map((issue, index) => <li key={index}>{issue.path && <code>{issue.path}</code>} {issue.message}</li>)}</ul>
      {issues.length > 50 && <p className="transfer-muted">and {issues.length - 50} more</p>}
    </div>
  )
}

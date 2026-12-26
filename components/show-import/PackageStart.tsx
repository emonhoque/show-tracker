'use client'

import { useState } from 'react'
import { ClipboardCopy, Download } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Disclosure } from '@/components/ui/disclosure'
import { downloadFile } from '@/lib/download'
import { useCopy } from '@/lib/hooks/use-copy'
import { exampleZip } from '@/lib/show-import/client'
import { importJsonSchema, type ContractIssue } from '@/lib/show-import/contract'
import { aiImportInstructions } from '@/lib/show-import/instructions'

/** What an AI assistant needs to write a package. All of it is made from the one contract. */
export function PreparePackage() {
  const copy = useCopy()
  const [building, setBuilding] = useState(false)
  const example = async () => {
    setBuilding(true)
    try { downloadFile(new Blob([(await exampleZip()) as BlobPart], { type: 'application/zip' }), 'show-import-example.zip') } finally { setBuilding(false) }
  }
  return (
    <Disclosure title="Prepare a package">
      <div className="import-prepare">
        <p className="transfer-muted">Give the instructions, the venue list and your posters or event links to an AI assistant.</p>
        <div className="transfer-actions">
          <Button variant="outline" onClick={() => void copy(aiImportInstructions(), 'Instructions')}><ClipboardCopy aria-hidden="true" />Copy instructions</Button>
          <Button variant="outline" asChild><a href="/api/show-import/admin/venues" download="show-tracker-venues.json"><Download aria-hidden="true" />Venue list</a></Button>
        </div>
        <div className="transfer-actions">
          <Button variant="ghost" size="sm" loading={building} onClick={() => void example()}>Example package</Button>
          <Button variant="ghost" size="sm" onClick={() => downloadFile(new Blob([JSON.stringify(importJsonSchema(), null, 2) + '\n'], { type: 'application/schema+json' }), 'show-import.schema.json')}>JSON schema</Button>
        </div>
      </div>
    </Disclosure>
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
